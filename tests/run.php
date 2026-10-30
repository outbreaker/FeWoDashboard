<?php
declare(strict_types=1);

putenv('DB_DRIVER=sqlite');
putenv('DB_DATABASE=:memory:');
require __DIR__ . '/../public/api/bootstrap.php';

$cases = [
    ['valid ISO date', valid_date('2026-10-30'), true],
    ['reject malformed date', valid_date('30.10.2026'), false],
    ['reject impossible date', valid_date('2026-02-30'), false],
    ['reject non-string date', valid_date(20261030), false],
];

$db = database();
$sqliteSchema = file_get_contents(__DIR__ . '/../database/migrations/001_initial_schema.sqlite.sql');
$db->exec($sqliteSchema);
$table = $db->query("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'bookings'")->fetchColumn();
$cases[] = ['SQLite schema includes bookings', (int)$table, 1];

$failed = 0;
foreach ($cases as [$name, $actual, $expected]) {
    if ($actual !== $expected) {
        fwrite(STDERR, "FAIL: {$name}\n");
        $failed++;
    }
}

if ($failed > 0) {
    exit(1);
}

fwrite(STDOUT, count($cases) . " validation tests passed.\n");
