<?php
declare(strict_types=1);

function push_decode_base64url(string $value): string|false
{
    if ($value === '' || preg_match('/\A[A-Za-z0-9_-]+\z/', $value) !== 1) {
        return false;
    }
    return base64_decode(strtr($value, '-_', '+/') . str_repeat('=', (4 - strlen($value) % 4) % 4), true);
}

function push_configuration(): ?array
{
    $publicKey = getenv('VAPID_PUBLIC_KEY') ?: '';
    $privateKey = getenv('VAPID_PRIVATE_KEY') ?: '';
    $subject = getenv('VAPID_SUBJECT') ?: '';
    if ($publicKey === '' || $privateKey === '' || $subject === '' || !is_file(__DIR__ . '/vendor/autoload.php')) {
        return null;
    }
    $decodedPublic = push_decode_base64url($publicKey);
    $decodedPrivate = push_decode_base64url($privateKey);
    $subjectScheme = strtolower((string)(parse_url($subject, PHP_URL_SCHEME) ?: ''));
    if (!is_string($decodedPublic) || strlen($decodedPublic) !== 65 || ord($decodedPublic[0]) !== 4
        || !is_string($decodedPrivate) || strlen($decodedPrivate) !== 32
        || !(($subjectScheme === 'https' && filter_var($subject, FILTER_VALIDATE_URL) !== false)
            || ($subjectScheme === 'mailto' && preg_match('/\Amailto:[^@\s]+@[^@\s]+\z/', $subject) === 1))) {
        return null;
    }
    return ['public_key' => $publicKey, 'private_key' => $privateKey, 'subject' => $subject];
}

function push_endpoint_is_allowed(string $endpoint): bool
{
    if (strlen($endpoint) > 2048 || filter_var($endpoint, FILTER_VALIDATE_URL) === false) {
        return false;
    }
    $parts = parse_url($endpoint);
    if (!is_array($parts) || strtolower((string)($parts['scheme'] ?? '')) !== 'https'
        || isset($parts['user']) || isset($parts['pass']) || (isset($parts['port']) && $parts['port'] !== 443)
        || !isset($parts['host']) || filter_var($parts['host'], FILTER_VALIDATE_IP) !== false) {
        return false;
    }
    $host = strtolower(rtrim((string)$parts['host'], '.'));
    foreach (['fcm.googleapis.com', 'push.services.mozilla.com', 'web.push.apple.com'] as $allowedHost) {
        if ($host === $allowedHost || str_ends_with($host, '.' . $allowedHost)) {
            return true;
        }
    }
    return false;
}

function push_p256_public_key_is_valid(string $point): bool
{
    if (strlen($point) !== 65 || ord($point[0]) !== 4) {
        return false;
    }

    $derPrefix = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200');
    $pem = "-----BEGIN PUBLIC KEY-----\n"
        . chunk_split(base64_encode($derPrefix . $point), 64, "\n")
        . "-----END PUBLIC KEY-----\n";
    $publicKey = @openssl_pkey_get_public($pem);
    if ($publicKey === false) {
        return false;
    }

    $privateKey = @openssl_pkey_new([
        'private_key_type' => OPENSSL_KEYTYPE_EC,
        'curve_name' => 'prime256v1',
    ]);
    return $privateKey !== false && @openssl_pkey_derive($publicKey, $privateKey, 32) !== false;
}

function push_subscription_data(mixed $input): ?array
{
    if (!is_array($input) || !is_string($input['endpoint'] ?? null) || !push_endpoint_is_allowed($input['endpoint'])
        || !is_array($input['keys'] ?? null) || !is_string($input['keys']['p256dh'] ?? null)
        || !is_string($input['keys']['auth'] ?? null)) {
        return null;
    }
    $p256dh = push_decode_base64url($input['keys']['p256dh']);
    $auth = push_decode_base64url($input['keys']['auth']);
    if (!is_string($p256dh) || !push_p256_public_key_is_valid($p256dh)
        || !is_string($auth) || strlen($auth) !== 16) {
        return null;
    }
    return [
        'endpoint' => $input['endpoint'],
        'p256dh' => $input['keys']['p256dh'],
        'auth' => $input['keys']['auth'],
    ];
}

function save_push_subscription(PDO $db, int $userId, int $tenantId, array $subscription): bool
{
    $endpointHash = hash('sha256', $subscription['endpoint']);
    $existing = $db->prepare('SELECT user_id FROM push_subscriptions WHERE endpoint_hash = ?');
    $existing->execute([$endpointHash]);
    $ownerId = $existing->fetchColumn();
    if ($ownerId !== false && (int)$ownerId !== $userId) {
        return false;
    }
    if ($ownerId !== false) {
        $save = $db->prepare('UPDATE push_subscriptions SET tenant_id = ?, p256dh = ?, auth = ? WHERE endpoint_hash = ? AND user_id = ?');
        $save->execute([$tenantId, $subscription['p256dh'], $subscription['auth'], $endpointHash, $userId]);
        return true;
    }
    $save = $db->prepare('INSERT INTO push_subscriptions (user_id, tenant_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?, ?, ?, ?, ?, ?)');
    $save->execute([$userId, $tenantId, $subscription['endpoint'], $endpointHash, $subscription['p256dh'], $subscription['auth']]);
    return true;
}

function push_unread_count(PDO $db, int $tenantId, int $userId): int
{
    $unread = $db->prepare('SELECT COUNT(*) FROM (
        SELECT e.id FROM audit_events e
        WHERE e.tenant_id = ? AND e.actor_user_id <> ?
            AND NOT EXISTS (
                SELECT 1 FROM audit_event_reads deleted
                WHERE deleted.event_id = e.id AND deleted.user_id = ? AND deleted.deleted_at IS NOT NULL
            )
        ORDER BY e.created_at DESC, e.id DESC LIMIT 40
    ) recent
    LEFT JOIN audit_event_reads r ON r.event_id = recent.id AND r.user_id = ?
    WHERE r.read_at IS NULL AND r.deleted_at IS NULL');
    $unread->execute([$tenantId, $userId, $userId, $userId]);
    return (int)$unread->fetchColumn();
}

function send_tenant_push_notifications(PDO $db, int $tenantId, int $actorUserId): void
{
    $config = push_configuration();
    if ($config === null) {
        return;
    }
    require_once __DIR__ . '/vendor/autoload.php';

    try {
        $query = $db->prepare("SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth
            FROM push_subscriptions s
            JOIN tenant_memberships m ON m.user_id = s.user_id AND m.tenant_id = ?
            JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active'
            JOIN users u ON u.id = m.user_id
        WHERE s.tenant_id = ? AND m.user_id <> ? AND u.account_status = 'active'
            ");
        $query->execute([$tenantId, $tenantId, $actorUserId]);
        $subscriptions = $query->fetchAll();
        if (!$subscriptions) {
            return;
        }

        $httpClient = \Http\Adapter\Guzzle7\Client::createWithConfig([
            'timeout' => 5,
            'connect_timeout' => 3,
            'allow_redirects' => false,
        ]);
        $webPush = new \Minishlink\WebPush\WebPush([
            'VAPID' => [
                'subject' => $config['subject'],
                'publicKey' => $config['public_key'],
                'privateKey' => $config['private_key'],
            ],
        ], ['TTL' => 60, 'urgency' => 'low'], $httpClient, null, null, $httpClient);
        foreach ($subscriptions as $subscription) {
            $payload = json_encode([
                'title' => 'FeWoDashboard',
                'body' => 'Es gibt neue Aktivitäten.',
                'count' => push_unread_count($db, $tenantId, (int)$subscription['user_id']),
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            try {
                $parsed = push_subscription_data([
                    'endpoint' => $subscription['endpoint'],
                    'keys' => ['p256dh' => $subscription['p256dh'], 'auth' => $subscription['auth']],
                ]);
                if ($parsed === null) {
                    $db->prepare('DELETE FROM push_subscriptions WHERE id = ?')->execute([$subscription['id']]);
                    continue;
                }
                $webPush->queueNotification(
                    \Minishlink\WebPush\Subscription::create([
                        'endpoint' => $subscription['endpoint'],
                        'keys' => ['p256dh' => $subscription['p256dh'], 'auth' => $subscription['auth']],
                        'contentEncoding' => 'aes128gcm',
                    ]),
                    $payload
                );
            } catch (Throwable) {
                $db->prepare('DELETE FROM push_subscriptions WHERE id = ?')->execute([$subscription['id']]);
            }
        }
        $webPush->flushPooled(static function ($report) use ($db): void {
            if ($report->isSubscriptionExpired()) {
                $endpointHash = hash('sha256', $report->getEndpoint());
                $db->prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?')->execute([$endpointHash]);
            }
        }, 20);
    } catch (Throwable) {
        error_log('Web Push delivery failed.');
    }
}
