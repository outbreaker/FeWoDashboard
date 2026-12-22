<?php
declare(strict_types=1);
require_once __DIR__ . '/push_helpers.php';

function record_audit_event(PDO $db, int $actorUserId, int $propertyId, string $entityType, int $entityId, string $action): ?int
{
    $property = $db->prepare('SELECT tenant_id FROM properties WHERE id = ?');
    $property->execute([$propertyId]);
    $tenantId = $property->fetchColumn();
    if ($tenantId === false) {
        return null;
    }

    $event = $db->prepare('INSERT INTO audit_events (tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (?, ?, ?, ?, ?, ?)');
    $event->execute([(int)$tenantId, $propertyId, $actorUserId, $entityType, $entityId, $action]);
    $eventId = (int)$db->lastInsertId();
    $recipients = $db->prepare('SELECT u.email FROM tenant_memberships m JOIN users u ON u.id = m.user_id
        JOIN notification_preferences pref ON pref.user_id = u.id AND pref.tenant_id = m.tenant_id AND pref.entity_type = ? AND pref.email_enabled = 1
        WHERE m.tenant_id = ? AND m.user_id <> ? AND u.account_status = \'active\'');
    $recipients->execute([$entityType, (int)$tenantId, $actorUserId]);
    // Collect only: callers schedule delivery after their transaction commits,
    // so a rollback never sends mail for a change that does not exist.
    $emails = $recipients->fetchAll(PDO::FETCH_COLUMN);
    if ($emails !== []) {
        $GLOBALS['pending_notification_emails'][] = ['emails' => $emails, 'entity_type' => $entityType, 'action' => $action];
    }
    if (push_configuration() !== null) {
        enqueue_push_notification($db, $eventId);
        return $eventId;
    }
    return null;
}

/** Send queued notification emails; call only after the write transaction committed. */
function schedule_notification_email_delivery(): void
{
    if (empty($GLOBALS['pending_notification_emails']) || !empty($GLOBALS['notification_email_scheduled'])) {
        return;
    }
    $GLOBALS['notification_email_scheduled'] = true;
    $pending = $GLOBALS['pending_notification_emails'];
    $GLOBALS['pending_notification_emails'] = [];
    register_shutdown_function(static function () use ($pending): void {
        ignore_user_abort(true);
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        send_notification_emails($pending);
    });
}

/** Send queued notification emails; $mailer is a test seam for mail(). */
function send_notification_emails(array $pending, ?callable $mailer = null): void
{
    $from = getenv('APP_MAIL_FROM') ?: '';
    if (!filter_var($from, FILTER_VALIDATE_EMAIL)) {
        error_log('Notification email configuration is invalid.');
        return;
    }
    $headers = "From: {$from}\r\nContent-Type: text/plain; charset=UTF-8\r\n";
    $mailer ??= static fn (string $to, string $subject, string $message, string $mailHeaders): bool => @mail($to, $subject, $message, $mailHeaders);
    foreach ($pending as $item) {
        foreach ($item['emails'] as $email) {
            if (!$mailer((string)$email, 'FeWoDashboard: neue Aktivität', "Es gibt eine neue Änderung ({$item['entity_type']}: {$item['action']}) in einer Ferienwohnung.", $headers)) {
                error_log('Notification email could not be sent.');
            }
        }
    }
}
