<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/bootstrap.php';
require __DIR__ . '/registration_security.php';

$deleted = cleanup_unverified_accounts(database());
fwrite(STDOUT, "Removed {$deleted} unverified account(s).\n");
