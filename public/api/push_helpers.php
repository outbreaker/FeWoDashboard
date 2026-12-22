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
    return $publicKey !== false;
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

function enqueue_push_notification(PDO $db, int $eventId): void
{
    $queue = $db->prepare('INSERT INTO push_notification_queue (event_id) VALUES (?)');
    $queue->execute([$eventId]);
}

function claim_push_notifications(PDO $db, int $limit = 10, ?int $eventId = null): array
{
    $limit = max(1, min(10, $limit));
    $driver = $db->getAttribute(PDO::ATTR_DRIVER_NAME);
    $lock = $driver === 'mysql' ? ' FOR UPDATE' : '';
    $db->beginTransaction();
    try {
        $eventFilter = $eventId === null ? '' : ' AND event_id = ?';
        $ready = $db->prepare("SELECT event_id, attempts FROM push_notification_queue
            WHERE status = 'pending' AND available_at <= CURRENT_TIMESTAMP
                AND (locked_until IS NULL OR locked_until <= CURRENT_TIMESTAMP)
                {$eventFilter} ORDER BY available_at, event_id LIMIT {$limit}{$lock}");
        $ready->execute($eventId === null ? [] : [$eventId]);
        $events = $ready->fetchAll();
        if ($events === []) {
            $db->commit();
            return [];
        }

        $token = bin2hex(random_bytes(16));
        $lockUntil = $driver === 'sqlite'
            ? "datetime('now', '+10 minutes')"
            : 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 10 MINUTE)';
        $claim = $db->prepare("UPDATE push_notification_queue SET lock_token = ?, locked_until = {$lockUntil}
            WHERE event_id = ? AND status = 'pending'
                AND available_at <= CURRENT_TIMESTAMP
                AND (locked_until IS NULL OR locked_until <= CURRENT_TIMESTAMP)");
        foreach ($events as $event) {
            $claim->execute([$token, (int)$event['event_id']]);
            $affectedRows = $claim->rowCount();
            if ($affectedRows > 1) {
                throw new RuntimeException('Push queue claim affected an unexpected number of rows.');
            }
            if ($affectedRows !== 1) {
                continue;
            }
        }
        $claimed = $db->prepare('SELECT q.event_id, q.attempts, e.tenant_id, e.actor_user_id
            FROM push_notification_queue q JOIN audit_events e ON e.id = q.event_id
            WHERE q.lock_token = ? ORDER BY q.event_id');
        $claimed->execute([$token]);
        $jobs = $claimed->fetchAll();
        $db->commit();
        foreach ($jobs as &$job) {
            $job['lock_token'] = $token;
        }
        unset($job);
        return $jobs;
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function finish_push_notification(PDO $db, int $eventId, string $lockToken, bool $delivered, int $attempts): void
{
    if ($delivered) {
        $delete = $db->prepare('DELETE FROM push_notification_queue WHERE event_id = ? AND lock_token = ?');
        $delete->execute([$eventId, $lockToken]);
        if ($delete->rowCount() !== 1) {
            error_log('Push queue completion lost its claim.');
        }
        return;
    }

    $nextAttempt = $attempts + 1;
    $status = $nextAttempt >= 8 ? 'failed' : 'pending';
    $delay = min(3600, 30 * (2 ** min($attempts, 7)));
    $driver = $db->getAttribute(PDO::ATTR_DRIVER_NAME);
    $availableAt = $driver === 'sqlite'
        ? "datetime('now', '+{$delay} seconds')"
        : "DATE_ADD(CURRENT_TIMESTAMP, INTERVAL {$delay} SECOND)";
    $retry = $db->prepare("UPDATE push_notification_queue
        SET status = ?, attempts = ?, available_at = {$availableAt}, locked_until = NULL,
            lock_token = NULL, last_error = 'Push delivery failed'
        WHERE event_id = ? AND lock_token = ?");
    $retry->execute([$status, $nextAttempt, $eventId, $lockToken]);
    if ($retry->rowCount() !== 1) {
        error_log('Push queue retry lost its claim.');
    }
}

function process_push_notification_queue(PDO $db, int $limit = 10, ?int $eventId = null, ?callable $deliver = null): int
{
    $deliver ??= 'send_tenant_push_notifications';
    $processed = 0;
    foreach (claim_push_notifications($db, $limit, $eventId) as $job) {
        try {
            $delivered = $deliver($db, (int)$job['tenant_id'], (int)$job['actor_user_id'], (int)$job['event_id']);
        } catch (Throwable) {
            error_log('Web Push delivery failed.');
            $delivered = false;
        }
        finish_push_notification($db, (int)$job['event_id'], (string)$job['lock_token'], $delivered, (int)$job['attempts']);
        $processed++;
    }
    return $processed;
}

function schedule_push_notification_delivery(PDO $db, ?int $eventId): void
{
    if ($eventId === null) {
        return;
    }
    register_shutdown_function(static function () use ($db, $eventId): void {
        ignore_user_abort(true);
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        try {
            process_push_notification_queue($db, 1, $eventId);
            process_push_notification_queue($db, 1);
        } catch (Throwable) {
            error_log('Web Push queue processing failed.');
        }
    });
}

function pending_push_subscriptions(PDO $db, int $tenantId, int $actorUserId, int $eventId): array
{
    $query = $db->prepare("SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth
        FROM push_subscriptions s
        JOIN tenant_memberships m ON m.user_id = s.user_id AND m.tenant_id = ?
        JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active'
        JOIN users u ON u.id = m.user_id
        WHERE s.tenant_id = ? AND m.user_id <> ? AND u.account_status = 'active'
            AND NOT EXISTS (
                SELECT 1 FROM notification_preferences pref JOIN audit_events ev ON ev.id = ?
                WHERE pref.user_id = s.user_id AND pref.tenant_id = ? AND pref.entity_type = ev.entity_type AND pref.push_enabled = 0
            )
            AND NOT EXISTS (
                SELECT 1 FROM push_notification_deliveries d
                WHERE d.event_id = ? AND d.subscription_id = s.id
            )");
    $query->execute([$tenantId, $tenantId, $actorUserId, $eventId, $tenantId, $eventId]);
    return $query->fetchAll();
}

function record_push_delivery(PDO $db, int $eventId, int $subscriptionId): void
{
    $conflict = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
        ? 'ON CONFLICT (event_id, subscription_id) DO NOTHING'
        : 'ON DUPLICATE KEY UPDATE subscription_id = VALUES(subscription_id)';
    $record = $db->prepare("INSERT INTO push_notification_deliveries (event_id, subscription_id) VALUES (?, ?) {$conflict}");
    $record->execute([$eventId, $subscriptionId]);
}

function send_tenant_push_notifications(PDO $db, int $tenantId, int $actorUserId, int $eventId): bool
{
    $config = push_configuration();
    if ($config === null) {
        return false;
    }
    require_once __DIR__ . '/vendor/autoload.php';

    $failed = false;
    try {
        $subscriptions = pending_push_subscriptions($db, $tenantId, $actorUserId, $eventId);
        if (!$subscriptions) {
            return true;
        }

        $httpConfig = [
            'timeout' => 5,
            'connect_timeout' => 3,
            'allow_redirects' => false,
            'http_errors' => false,
        ];
        $httpClient = new \GuzzleHttp\Client($httpConfig);
        $asyncClient = \Http\Adapter\Guzzle7\Client::createWithConfig($httpConfig);
        $webPush = new \Minishlink\WebPush\WebPush([
            'VAPID' => [
                'subject' => $config['subject'],
                'publicKey' => $config['public_key'],
                'privateKey' => $config['private_key'],
            ],
        ], ['TTL' => 60, 'urgency' => 'low'], $httpClient, null, null, $asyncClient);
        $subscriptionIds = [];
        foreach ($subscriptions as $subscription) {
            $parsed = push_subscription_data([
                'endpoint' => $subscription['endpoint'],
                'keys' => ['p256dh' => $subscription['p256dh'], 'auth' => $subscription['auth']],
            ]);
            if ($parsed === null) {
                $db->prepare('DELETE FROM push_subscriptions WHERE id = ?')->execute([$subscription['id']]);
                continue;
            }
            $payload = json_encode([
                'title' => 'FeWoDashboard',
                'body' => 'Es gibt neue Aktivitäten.',
                'count' => push_unread_count($db, $tenantId, (int)$subscription['user_id']),
                'tenantId' => $tenantId,
                'eventId' => $eventId,
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            try {
                $webPush->queueNotification(
                    \Minishlink\WebPush\Subscription::create([
                        'endpoint' => $subscription['endpoint'],
                        'keys' => ['p256dh' => $subscription['p256dh'], 'auth' => $subscription['auth']],
                        'contentEncoding' => 'aes128gcm',
                    ]),
                    $payload
                );
                $subscriptionIds[$subscription['endpoint']] = (int)$subscription['id'];
            } catch (Throwable) {
                $failed = true;
                error_log('Web Push subscription could not be queued.');
            }
        }
        $webPush->flushPooled(static function ($report) use ($db, $eventId, $subscriptionIds, &$failed): void {
            if ($report->isSubscriptionExpired()) {
                $endpointHash = hash('sha256', $report->getEndpoint());
                $db->prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?')->execute([$endpointHash]);
            } elseif (!$report->isSuccess()) {
                $failed = true;
            } else {
                record_push_delivery($db, $eventId, $subscriptionIds[$report->getEndpoint()]);
            }
        }, 20);
        return !$failed;
    } catch (Throwable) {
        error_log('Web Push delivery failed.');
        return false;
    }
}
