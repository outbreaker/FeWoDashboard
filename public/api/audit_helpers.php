<?php
declare(strict_types=1);

function record_audit_event(PDO $db, int $actorUserId, int $propertyId, string $entityType, int $entityId, string $action): void
{
    $property = $db->prepare('SELECT tenant_id FROM properties WHERE id = ?');
    $property->execute([$propertyId]);
    $tenantId = $property->fetchColumn();
    if ($tenantId === false) {
        return;
    }

    $event = $db->prepare('INSERT INTO audit_events (tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (?, ?, ?, ?, ?, ?)');
    $event->execute([(int)$tenantId, $propertyId, $actorUserId, $entityType, $entityId, $action]);
}
