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
$db->exec("CREATE TABLE users (id INTEGER PRIMARY KEY, account_status TEXT NOT NULL DEFAULT 'active')");
$db->exec("CREATE TABLE tenants (id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active')");
$db->exec('INSERT INTO users (id) VALUES (1), (2)');
$db->exec('INSERT INTO tenants (id) VALUES (11), (12)');
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/032_push_subscriptions.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/033_push_subscription_tenants.sqlite.sql'));
$db->exec('CREATE TABLE audit_events (id INTEGER PRIMARY KEY, tenant_id INTEGER, property_id INTEGER, actor_user_id INTEGER, entity_type TEXT, entity_id INTEGER, action TEXT, created_at TEXT)');
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/034_push_notification_queue.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/035_push_notification_deliveries.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/041_notification_preferences.sqlite.sql'));
$assert('Authenticated user can save a push subscription', save_push_subscription($db, 1, 11, $parsedSubscription), true);
$updated = $parsedSubscription;
$updated['auth'] = $base64url(str_repeat("\x03", 16));
$assert('Same user can refresh subscription keys', save_push_subscription($db, 1, 12, $updated), true);
$assert('Tenant switching updates the subscription scope', (int)$db->query('SELECT tenant_id FROM push_subscriptions')->fetchColumn(), 12);
$assert('Another user cannot claim the same endpoint', save_push_subscription($db, 2, 11, $parsedSubscription), false);
$assert('Subscription remains owned by its original user', (int)$db->query('SELECT user_id FROM push_subscriptions')->fetchColumn(), 1);
$db->exec('CREATE TABLE audit_event_reads (event_id INTEGER, user_id INTEGER, read_at TEXT, deleted_at TEXT, PRIMARY KEY (event_id, user_id))');
$db->exec("INSERT INTO audit_events (id, tenant_id, actor_user_id, created_at) VALUES (1, 11, 1, '2026-01-01')");
for ($eventId = 2; $eventId <= 41; $eventId++) {
    $db->exec("INSERT INTO audit_events (id, tenant_id, actor_user_id, created_at) VALUES ($eventId, 11, 1, '2026-01-02')");
    $db->exec("INSERT INTO audit_event_reads (event_id, user_id, deleted_at) VALUES ($eventId, 2, '2026-01-03')");
}
$db->exec("INSERT INTO audit_events (id, tenant_id, actor_user_id, created_at) VALUES (42, 11, 1, '2026-01-04'), (43, 12, 1, '2026-01-04'), (44, 11, 2, '2026-01-04')");
$db->exec("INSERT INTO audit_event_reads (event_id, user_id, read_at) VALUES (42, 2, '2026-01-05')");
$assert('Unread count filters deleted events before the latest-40 limit', push_unread_count($db, 11, 2), 1);
$db->beginTransaction();
$db->exec("INSERT INTO audit_events (id, tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (100, 11, 1, 1, 'transaction', 100, 'created')");
enqueue_push_notification($db, 100);
$assert('Push job is inserted with the audit event transaction', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 100')->fetchColumn(), 1);
$db->rollBack();
$assert('Rolled-back audit transaction removes both event and push job', [
    (int)$db->query('SELECT COUNT(*) FROM audit_events WHERE id = 100')->fetchColumn(),
    (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 100')->fetchColumn(),
], [0, 0]);
enqueue_push_notification($db, 1);
$claimed = claim_push_notifications($db, 1);
$assert('Worker claims only a ready event with its tenant scope', [(int)$claimed[0]['event_id'], (int)$claimed[0]['tenant_id'], (int)$claimed[0]['actor_user_id']], [1, 11, 1]);
$assert('A live claim is not returned to a concurrent worker', claim_push_notifications($db, 1), []);
finish_push_notification($db, 1, $claimed[0]['lock_token'], false, (int)$claimed[0]['attempts']);
$assert('Failed push jobs return to pending with an incremented attempt', [$db->query('SELECT status FROM push_notification_queue WHERE event_id = 1')->fetchColumn(), (int)$db->query('SELECT attempts FROM push_notification_queue WHERE event_id = 1')->fetchColumn()], ['pending', 1]);
$db->exec("UPDATE push_notification_queue SET available_at = CURRENT_TIMESTAMP WHERE event_id = 1");
$claimed = claim_push_notifications($db, 1);
finish_push_notification($db, 1, $claimed[0]['lock_token'], true, (int)$claimed[0]['attempts']);
$assert('Successfully delivered push job is removed from the queue', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 1')->fetchColumn(), 0);
$db->exec("INSERT INTO push_notification_queue (event_id, attempts) VALUES (2, 7)");
$claimed = claim_push_notifications($db, 1);
finish_push_notification($db, 2, $claimed[0]['lock_token'], false, (int)$claimed[0]['attempts']);
$assert('Exhausted push jobs are retained as failed', $db->query('SELECT status FROM push_notification_queue WHERE event_id = 2')->fetchColumn(), 'failed');
enqueue_push_notification($db, 42);
$deliveredEvents = [];
$delivered = static function (PDO $connection, int $tenantId, int $actorId, int $eventId) use (&$deliveredEvents): bool {
    $deliveredEvents[] = [$tenantId, $actorId, $eventId];
    return true;
};
$assert('Request-triggered delivery processes the committed event', process_push_notification_queue($db, 1, 42, $delivered), 1);
$assert('Delivery receives the originating tenant and actor', $deliveredEvents, [[11, 1, 42]]);
$assert('Request-triggered delivery removes the delivered job', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 42')->fetchColumn(), 0);
enqueue_push_notification($db, 43);
$failedDelivery = static fn(PDO $connection, int $tenantId, int $actorId, int $eventId): bool => false;
$assert('Failed request-triggered delivery is processed once', process_push_notification_queue($db, 1, 43, $failedDelivery), 1);
$assert('Failed request-triggered delivery remains queued for retry', $db->query('SELECT status FROM push_notification_queue WHERE event_id = 43')->fetchColumn(), 'pending');
$db->exec('CREATE TABLE tenant_memberships (user_id INTEGER, tenant_id INTEGER, PRIMARY KEY (user_id, tenant_id))');
$db->exec('INSERT INTO users (id) VALUES (3), (4)');
$db->exec('INSERT INTO tenant_memberships (user_id, tenant_id) VALUES (1, 11), (2, 11), (2, 12), (3, 11), (4, 12)');
$device = static function (string $name) use ($parsedSubscription): array {
    return [...$parsedSubscription, 'endpoint' => 'https://fcm.googleapis.com/fcm/send/' . $name];
};
save_push_subscription($db, 2, 11, $device('phone'));
save_push_subscription($db, 2, 11, $device('laptop'));
save_push_subscription($db, 3, 11, $device('other-user'));
save_push_subscription($db, 4, 12, $device('other-tenant'));
$targets = pending_push_subscriptions($db, 11, 1, 1);
$assert('Delivery selects each eligible device, excluding actor and other tenants', array_column($targets, 'user_id'), [2, 2, 3]);
$db->exec("UPDATE audit_events SET entity_type = 'transaction' WHERE id = 1");
$db->exec("INSERT INTO notification_preferences (user_id, tenant_id, entity_type, push_enabled, email_enabled) VALUES (2, 11, 'transaction', 0, 1)");
$assert('Disabled push preference excludes the user from delivery', array_column(pending_push_subscriptions($db, 11, 1, 1), 'user_id'), [3]);
$db->exec('DELETE FROM notification_preferences');
$assert('Removing the preference restores push delivery', array_column(pending_push_subscriptions($db, 11, 1, 1), 'user_id'), [2, 2, 3]);
require __DIR__ . '/../public/api/audit_helpers.php';
$db->exec('ALTER TABLE users ADD COLUMN email TEXT');
$db->exec("UPDATE users SET email = 'user' || id || '@example.invalid'");
$db->exec('CREATE TABLE properties (id INTEGER PRIMARY KEY, tenant_id INTEGER)');
$db->exec('INSERT INTO properties (id, tenant_id) VALUES (1, 11)');
$db->exec("INSERT INTO notification_preferences (user_id, tenant_id, entity_type, push_enabled, email_enabled) VALUES (2, 11, 'transaction', 1, 1), (3, 11, 'document', 1, 1), (4, 12, 'transaction', 1, 1)");
record_audit_event($db, 1, 1, 'transaction', 7, 'created');
$assert('Email preference selects only opted-in members of the tenant and type', $GLOBALS['pending_notification_emails'][0]['emails'] ?? [], ['user2@example.invalid']);
$pendingMail = [['emails' => ['user2@example.invalid'], 'entity_type' => 'transaction', 'action' => 'created']];
$sentMail = [];
putenv('APP_MAIL_FROM=dashboard@example.invalid');
send_notification_emails($pendingMail, static function (string $to, string $subject, string $message, string $headers) use (&$sentMail): bool {
    $sentMail[] = [$to, $subject, $headers];
    return true;
});
$assert('Notification email uses the configured sender', $sentMail, [['user2@example.invalid', 'FeWoDashboard: neue Aktivität', "From: dashboard@example.invalid\r\nContent-Type: text/plain; charset=UTF-8\r\n"]]);
$sentMail = [];
$mailLog = tempnam(sys_get_temp_dir(), 'mail-log-');
$previousErrorLog = ini_set('error_log', $mailLog);
putenv('APP_MAIL_FROM=not-an-email');
send_notification_emails($pendingMail, static function () use (&$sentMail): bool { $sentMail[] = true; return true; });
$assert('Invalid sender configuration sends nothing at all', $sentMail, []);
$assert('Invalid sender configuration is logged', str_contains((string)file_get_contents($mailLog), 'Notification email configuration is invalid.'), true);
ini_set('error_log', $previousErrorLog === false ? '' : $previousErrorLog);
unlink($mailLog);
putenv('APP_MAIL_FROM=dashboard@example.invalid');
$mailAttempts = 0;
send_notification_emails($pendingMail, static function () use (&$mailAttempts): bool { $mailAttempts++; return false; });
$assert('Send failure is attempted once and handled without throwing', $mailAttempts, 1);
putenv('APP_MAIL_FROM');
$GLOBALS['pending_notification_emails'] = [];
$db->exec('DELETE FROM notification_preferences');
$db->exec("UPDATE users SET account_status = 'disabled' WHERE id = 3");
$assert('Inactive users are excluded from delivery', count(pending_push_subscriptions($db, 11, 1, 1)), 2);
$db->exec("UPDATE users SET account_status = 'active' WHERE id = 3");
$db->exec("UPDATE tenants SET status = 'suspended' WHERE id = 11");
$assert('Inactive tenants are excluded from delivery', pending_push_subscriptions($db, 11, 1, 1), []);
$db->exec("UPDATE tenants SET status = 'active' WHERE id = 11");
$db->exec('DELETE FROM tenant_memberships WHERE user_id = 3 AND tenant_id = 11');
$assert('Removed memberships are excluded from delivery', count(pending_push_subscriptions($db, 11, 1, 1)), 2);
$db->exec('INSERT INTO tenant_memberships (user_id, tenant_id) VALUES (3, 11)');

enqueue_push_notification($db, 1);
$sent = [];
$failOnce = true;
$partialDelivery = static function (PDO $connection, int $tenantId, int $actorId, int $eventId) use (&$sent, &$failOnce): bool {
    $success = true;
    foreach (pending_push_subscriptions($connection, $tenantId, $actorId, $eventId) as $target) {
        $sent[] = [(int)$target['id'], $eventId];
        if ($failOnce && (int)$target['user_id'] === 3) {
            $failOnce = false;
            $success = false;
            continue;
        }
        record_push_delivery($connection, $eventId, (int)$target['id']);
    }
    return $success;
};
process_push_notification_queue($db, 1, 1, $partialDelivery);
$assert('Partial failure leaves the event queued', (int)$db->query('SELECT attempts FROM push_notification_queue WHERE event_id = 1')->fetchColumn(), 1);
$assert('Partial success is persisted separately for each device', (int)$db->query('SELECT COUNT(*) FROM push_notification_deliveries WHERE event_id = 1')->fetchColumn(), 2);
record_push_delivery($db, 1, (int)$targets[0]['id']);
$assert('Repeated success receipts are idempotent', (int)$db->query('SELECT COUNT(*) FROM push_notification_deliveries WHERE event_id = 1')->fetchColumn(), 2);
$assert('Retry targets only the failed user device', array_column(pending_push_subscriptions($db, 11, 1, 1), 'user_id'), [3]);
$db->exec("UPDATE push_notification_queue SET available_at = CURRENT_TIMESTAMP WHERE event_id = 1");
process_push_notification_queue($db, 1, 1, $partialDelivery);
$assert('Retry does not resend either successful device of the same user', $sent, [
    [(int)$targets[0]['id'], 1], [(int)$targets[1]['id'], 1], [(int)$targets[2]['id'], 1], [(int)$targets[2]['id'], 1],
]);
$assert('Event completes after its remaining recipient succeeds', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 1')->fetchColumn(), 0);
$assert('Success receipts survive queue completion', pending_push_subscriptions($db, 11, 1, 1), []);
$assert('Distinct events with identical content still target every device', count(pending_push_subscriptions($db, 11, 1, 42)), 3);
$assert('Receipts do not suppress a different tenant', array_column(pending_push_subscriptions($db, 12, 1, 43), 'user_id'), [4]);
$db->exec('DELETE FROM audit_events WHERE id = 1');
$assert('Deleting an audit event cleans up its delivery receipts', (int)$db->query('SELECT COUNT(*) FROM push_notification_deliveries')->fetchColumn(), 0);
record_push_delivery($db, 42, (int)$targets[0]['id']);
$db->prepare('DELETE FROM push_subscriptions WHERE id = ?')->execute([$targets[0]['id']]);
$assert('Deleting a subscription cleans up its delivery receipts', (int)$db->query('SELECT COUNT(*) FROM push_notification_deliveries')->fetchColumn(), 0);
$db->exec('DELETE FROM push_subscriptions WHERE user_id <> 1');
$db->exec('DELETE FROM users WHERE id = 1');
$assert('Deleting a user cascades to its push subscriptions', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions')->fetchColumn(), 0);

echo "$checks Web Push validation checks passed.\n";
