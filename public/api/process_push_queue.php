<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/push_helpers.php';

$db = database();
if (push_configuration() === null) {
    fwrite(STDERR, "Web Push is not configured.\n");
    exit(1);
}

$processed = 0;
foreach (claim_push_notifications($db) as $job) {
    $delivered = send_tenant_push_notifications(
        $db,
        (int)$job['tenant_id'],
        (int)$job['actor_user_id'],
        (int)$job['event_id']
    );
    finish_push_notification(
        $db,
        (int)$job['event_id'],
        (string)$job['lock_token'],
        $delivered,
        (int)$job['attempts']
    );
    $processed++;
}

fwrite(STDOUT, "Processed {$processed} queued push notification job(s).\n");
