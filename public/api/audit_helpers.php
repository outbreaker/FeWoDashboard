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
    foreach ($recipients->fetchAll(PDO::FETCH_COLUMN) as $email) {
        @mail((string)$email, 'FeWoDashboard: neue Aktivität', "Es gibt eine neue Änderung ({$entityType}: {$action}) in einer Ferienwohnung.", ['Content-Type' => 'text/plain; charset=UTF-8']);
    }
    if (push_configuration() !== null) {
        enqueue_push_notification($db, $eventId);
        return $eventId;
    }
    return null;
}
