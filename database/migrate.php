<?php
declare(strict_types=1);

$database = getenv('DB_DATABASE') ?: '';
$user = getenv('DB_USER') ?: '';
$password = getenv('DB_PASSWORD');
if ($database === '' || $user === '' || $password === false) {
    fwrite(STDERR, "DB_HOST, DB_DATABASE, DB_USER und DB_PASSWORD müssen gesetzt sein.\n");
    exit(1);
}

$host = getenv('DB_HOST') ?: '127.0.0.1';
$port = getenv('DB_PORT') ?: '3306';
$pdo = new PDO(
    sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $host, $port, $database),
    $user,
    $password,
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]
);
$pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(255) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');

foreach (glob(__DIR__ . '/migrations/*.sql') as $migration) {
    $version = basename($migration);
    $check = $pdo->prepare('SELECT 1 FROM schema_migrations WHERE version = ?');
    $check->execute([$version]);
    if ($check->fetchColumn()) {
        continue;
    }
    $pdo->beginTransaction();
    try {
        foreach (array_filter(array_map('trim', explode(';', (string)file_get_contents($migration)))) as $statement) {
            $pdo->exec($statement);
        }
        $record = $pdo->prepare('INSERT INTO schema_migrations (version) VALUES (?)');
        $record->execute([$version]);
        $pdo->commit();
        fwrite(STDOUT, "Applied {$version}\n");
    } catch (Throwable $error) {
        $pdo->rollBack();
        throw $error;
    }
}
