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
        'p256dh' => $base64url("\x04" . str_repeat("\x01", 64)),
        'auth' => $base64url(str_repeat("\x02", 16)),
    ],
];
$parsedSubscription = push_subscription_data($subscription);
$assert('Valid browser subscription keys are accepted', is_array($parsedSubscription), true);
$assert('Malformed public key is rejected', push_subscription_data([
    ...$subscription,
    'keys' => [...$subscription['keys'], 'p256dh' => $base64url(str_repeat("\x01", 65))],
]), null);

$db = new PDO('sqlite::memory:');
$db->exec('PRAGMA foreign_keys = ON');
$db->exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
$db->exec('INSERT INTO users (id) VALUES (1), (2)');
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/032_push_subscriptions.sqlite.sql'));
$assert('Authenticated user can save a push subscription', save_push_subscription($db, 1, $parsedSubscription), true);
$updated = $parsedSubscription;
$updated['auth'] = $base64url(str_repeat("\x03", 16));
$assert('Same user can refresh subscription keys', save_push_subscription($db, 1, $updated), true);
$assert('Another user cannot claim the same endpoint', save_push_subscription($db, 2, $parsedSubscription), false);
$assert('Subscription remains owned by its original user', (int)$db->query('SELECT user_id FROM push_subscriptions')->fetchColumn(), 1);
$db->exec('DELETE FROM users WHERE id = 1');
$assert('Deleting a user cascades to its push subscriptions', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions')->fetchColumn(), 0);

echo "$checks Web Push validation checks passed.\n";
