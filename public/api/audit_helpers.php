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
    if (push_configuration() !== null) {
        enqueue_push_notification($db, $eventId);
        return $eventId;
    }
    return null;
}
