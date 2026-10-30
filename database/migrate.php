<?php
declare(strict_types=1);

$driver = getenv('DB_DRIVER') ?: 'mysql';
$bootstrap = getenv('FEWODASHBOARD_API_BOOTSTRAP') ?: __DIR__ . '/../public/api/bootstrap.php';
require_once $bootstrap;
$pdo = database();
$pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(255) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');

$pattern = $driver === 'sqlite' ? __DIR__ . '/migrations/*.sqlite.sql' : __DIR__ . '/migrations/*.sql';
$migrations = glob($pattern) ?: [];
if ($driver !== 'sqlite') {
    $migrations = array_values(array_filter($migrations, static fn(string $file): bool => !str_ends_with($file, '.sqlite.sql')));
}
foreach ($migrations as $migration) {
    $version = basename($migration);
    $check = $pdo->prepare('SELECT 1 FROM schema_migrations WHERE version = ?');
    $check->execute([$version]);
    if ($check->fetchColumn()) {
        continue;
    }
    if ($driver === 'sqlite') {
        $pdo->beginTransaction();
    }
    try {
        $contents = (string)file_get_contents($migration);
        if ($driver === 'sqlite') {
            $pdo->exec($contents);
        } else {
            foreach (array_filter(array_map('trim', explode(';', $contents))) as $statement) {
                $pdo->exec($statement);
            }
        }
        $record = $pdo->prepare('INSERT INTO schema_migrations (version) VALUES (?)');
        $record->execute([$version]);
        if ($driver === 'sqlite') {
            $pdo->commit();
        }
        fwrite(STDOUT, "Applied {$version}\n");
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}
