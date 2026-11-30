<?php
declare(strict_types=1);

putenv('DB_DRIVER=sqlite');
putenv('DB_DATABASE=:memory:');
require __DIR__ . '/../public/api/bootstrap.php';
require __DIR__ . '/../public/api/push_helpers.php';

$checks = 0;
$assert = static function (string $name, mixed $actual, mixed $expected) use (&$checks): void {
    if ($actual !== $expected) {
        throw new RuntimeException("$name failed: " . var_export($actual, true));
    }
    $checks++;
};
$base64url = static fn(string $value): string => rtrim(strtr(base64_encode($value), '+/', '-_'), '=');

putenv('VAPID_PUBLIC_KEY=');
putenv('VAPID_PRIVATE_KEY=');
putenv('VAPID_SUBJECT=');
$assert('Push is disabled unless VAPID is configured', push_configuration(), null);
$assert('FCM endpoint is allowed', push_endpoint_is_allowed('https://fcm.googleapis.com/fcm/send/endpoint'), true);
$assert('Mozilla push endpoint is allowed', push_endpoint_is_allowed('https://updates.push.services.mozilla.com/wpush/v2/endpoint'), true);
$assert('Reject HTTP push endpoint', push_endpoint_is_allowed('http://fcm.googleapis.com/fcm/send/endpoint'), false);
$assert('Reject untrusted endpoint host', push_endpoint_is_allowed('https://example.com/push'), false);
$assert('Reject loopback IP endpoint', push_endpoint_is_allowed('https://127.0.0.1/push'), false);
$assert('Reject non-standard push port', push_endpoint_is_allowed('https://fcm.googleapis.com:8443/push'), false);

$subscription = [
    'endpoint' => 'https://fcm.googleapis.com/fcm/send/test-endpoint',
    'keys' => [
        'p256dh' => '',
        'auth' => $base64url(str_repeat("\x02", 16)),
    ],
];
$keyPair = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
$keyDetails = openssl_pkey_get_details($keyPair);
$subscription['keys']['p256dh'] = $base64url("\x04" . $keyDetails['ec']['x'] . $keyDetails['ec']['y']);
$parsedSubscription = push_subscription_data($subscription);
$assert('Valid browser subscription keys are accepted', is_array($parsedSubscription), true);
$assert('Malformed public key is rejected', push_subscription_data([
    ...$subscription,
    'keys' => [...$subscription['keys'], 'p256dh' => $base64url(str_repeat("\x01", 65))],
]), null);
$assert('Off-curve P-256 point is rejected', push_subscription_data([
    ...$subscription,
    'keys' => [...$subscription['keys'], 'p256dh' => $base64url("\x04" . str_repeat("\x00", 64))],
]), null);

$db = new PDO('sqlite::memory:');
$db->exec('PRAGMA foreign_keys = ON');
$db->exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
$db->exec('CREATE TABLE tenants (id INTEGER PRIMARY KEY)');
$db->exec('INSERT INTO users (id) VALUES (1), (2)');
$db->exec('INSERT INTO tenants (id) VALUES (11), (12)');
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/032_push_subscriptions.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/033_push_subscription_tenants.sqlite.sql'));
$assert('Authenticated user can save a push subscription', save_push_subscription($db, 1, 11, $parsedSubscription), true);
$updated = $parsedSubscription;
$updated['auth'] = $base64url(str_repeat("\x03", 16));
$assert('Same user can refresh subscription keys', save_push_subscription($db, 1, 12, $updated), true);
$assert('Tenant switching updates the subscription scope', (int)$db->query('SELECT tenant_id FROM push_subscriptions')->fetchColumn(), 12);
$assert('Another user cannot claim the same endpoint', save_push_subscription($db, 2, 11, $parsedSubscription), false);
$assert('Subscription remains owned by its original user', (int)$db->query('SELECT user_id FROM push_subscriptions')->fetchColumn(), 1);
$db->exec('CREATE TABLE audit_events (id INTEGER PRIMARY KEY, tenant_id INTEGER, actor_user_id INTEGER, created_at TEXT)');
$db->exec('CREATE TABLE audit_event_reads (event_id INTEGER, user_id INTEGER, read_at TEXT, deleted_at TEXT, PRIMARY KEY (event_id, user_id))');
$db->exec("INSERT INTO audit_events (id, tenant_id, actor_user_id, created_at) VALUES (1, 11, 1, '2026-01-01')");
for ($eventId = 2; $eventId <= 41; $eventId++) {
    $db->exec("INSERT INTO audit_events (id, tenant_id, actor_user_id, created_at) VALUES ($eventId, 11, 1, '2026-01-02')");
    $db->exec("INSERT INTO audit_event_reads (event_id, user_id, deleted_at) VALUES ($eventId, 2, '2026-01-03')");
}
$db->exec("INSERT INTO audit_events (id, tenant_id, actor_user_id, created_at) VALUES (42, 11, 1, '2026-01-04'), (43, 12, 1, '2026-01-04'), (44, 11, 2, '2026-01-04')");
$db->exec("INSERT INTO audit_event_reads (event_id, user_id, read_at) VALUES (42, 2, '2026-01-05')");
$assert('Unread count filters deleted events before the latest-40 limit', push_unread_count($db, 11, 2), 1);
$db->exec('DELETE FROM users WHERE id = 1');
$assert('Deleting a user cascades to its push subscriptions', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions')->fetchColumn(), 0);

echo "$checks Web Push validation checks passed.\n";
