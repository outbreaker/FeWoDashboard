<?php
declare(strict_types=1);

function application_root(): string
{
    return dirname(__DIR__);
}

$configFile = getenv('FEWODASHBOARD_CONFIG');
if ($configFile === false || $configFile === '') {
    $documentRootConfig = dirname(__DIR__) . '/fewodashboard-config.php';
    $configFile = is_file($documentRootConfig) ? $documentRootConfig : dirname(__DIR__) . '/../fewodashboard-config.php';
}
if (is_file($configFile)) {
    $runtimeConfig = require $configFile;
    if (is_array($runtimeConfig)) {
        foreach ($runtimeConfig as $key => $value) {
            $environmentValue = is_string($key) ? getenv($key) : false;
            if (is_string($key) && is_string($value) && ($environmentValue === false || $environmentValue === '')) {
                putenv($key . '=' . $value);
            }
        }
    }
}

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function database(): PDO
{
    static $connection;
    if ($connection instanceof PDO) {
        return $connection;
    }

    $driver = getenv('DB_DRIVER') ?: 'mysql';
    if ($driver === 'sqlite') {
        $database = getenv('DB_DATABASE') ?: '';
        if ($database === '') {
            respond(['error' => 'SQLite-Datenbank ist nicht konfiguriert.'], 500);
        }
        $connection = new PDO('sqlite:' . $database, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $connection->exec('PRAGMA foreign_keys = ON');
        $connection->exec('PRAGMA busy_timeout = 5000');
        return $connection;
    }

    if ($driver !== 'mysql') {
        respond(['error' => 'Datenbanktreiber wird nicht unterstützt.'], 500);
    }

    $host = getenv('DB_HOST') ?: '127.0.0.1';
    $port = getenv('DB_PORT') ?: '3306';
    $database = getenv('DB_DATABASE') ?: '';
    $user = getenv('DB_USER') ?: '';
    $password = getenv('DB_PASSWORD');
    if ($database === '' || $user === '' || $password === false) {
        respond(['error' => 'Datenbankverbindung ist nicht konfiguriert.'], 500);
    }

    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $host, $port, $database);
    $connection = new PDO($dsn, $user, $password, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $connection;
}

function request_data(): array
{
    $body = file_get_contents('php://input');
    $data = json_decode($body ?: '{}', true);
    if (!is_array($data)) {
        respond(['error' => 'Ungültige Anfrage.'], 400);
    }
    return $data;
}

function require_user(): array
{
    if (!isset($_SESSION['user'])) {
        respond(['error' => 'Bitte melden Sie sich an.'], 401);
    }
    return $_SESSION['user'];
}

function require_csrf(): void
{
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!isset($_SESSION['csrf']) || !is_string($token) || !hash_equals($_SESSION['csrf'], $token)) {
        respond(['error' => 'Sitzung abgelaufen. Bitte laden Sie die Seite neu.', 'code' => 'csrf_invalid'], 403);
    }
}

function valid_date(mixed $value): bool
{
    if (!is_string($value)) {
        return false;
    }
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    return $date !== false && $date->format('Y-m-d') === $value;
}
