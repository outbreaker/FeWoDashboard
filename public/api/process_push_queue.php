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

$processed = process_push_notification_queue($db);

fwrite(STDOUT, "Processed {$processed} queued push notification job(s).\n");
