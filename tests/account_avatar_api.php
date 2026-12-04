<?php
declare(strict_types=1);

$directory = sys_get_temp_dir() . '/fewo-avatar-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
mkdir($directory . '/sessions', 0700);
file_put_contents($directory . '/config.php', '<?php return ["APP_STORAGE_PATH" => ' . var_export($directory . '/storage', true) . '];');
$server = null;
$checks = 0;
try {
    $db = new PDO('sqlite:' . $directory . '/database.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $db->exec('PRAGMA foreign_keys = ON');
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        $db->exec((string)file_get_contents($migration));
    }
    $password = 'AvatarTestPassword123!';
    $insert = $db->prepare("INSERT INTO users (name, email, password_hash, role, account_status, email_verified_at, can_create_properties) VALUES (?, ?, ?, 'admin', 'active', CURRENT_TIMESTAMP, 1)");
    $insert->execute(['Avatar test', 'avatar@example.test', password_hash($password, PASSWORD_DEFAULT)]);

    $equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
        if ($actual !== $expected) {
            throw new RuntimeException($label . ': expected ' . json_encode($expected) . ', got ' . json_encode($actual));
        }
        $checks++;
    };

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    if ($socket === false) throw new RuntimeException($error);
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $base = 'http://' . $address . '/api';
    $sessionDirectory = $directory . '/storage/sessions';
    mkdir($sessionDirectory, 0700, true);
    $server = proc_open(
        [PHP_BINARY, '-d', 'session.save_path=' . $sessionDirectory, '-S', $address, __DIR__ . '/fixtures/oauth_router.php'],
        [0 => ['pipe', 'r'], 1 => ['file', $directory . '/server.log', 'a'], 2 => ['file', $directory . '/server.log', 'a']],
        $pipes,
        null,
        array_merge(getenv(), [
            'DB_DRIVER' => 'sqlite',
            'DB_DATABASE' => $directory . '/database.sqlite',
            'APP_STORAGE_PATH' => '',
            'FEWODASHBOARD_CONFIG' => $directory . '/config.php',
            'APP_ENV' => 'local',
            'XDEBUG_MODE' => 'off',
        ])
    );
    if (!is_resource($server)) throw new RuntimeException('Could not start account avatar API server');
    fclose($pipes[0]);
    $ready = false;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $connection = @stream_socket_client('tcp://' . $address, $errno, $error, 0.1);
        if ($connection !== false) {
            fclose($connection);
            $ready = true;
            break;
        }
        usleep(20000);
    }
    if (!$ready) throw new RuntimeException('Account avatar API server did not become ready');

    $cookies = [];
    $csrf = '';
    $request = static function (string $path, string $method = 'GET', ?string $body = null, array $extraHeaders = [], bool $sendCsrf = true) use ($base, &$cookies, &$csrf): array {
        $headers = $extraHeaders;
        if ($cookies) {
            $pairs = [];
            foreach ($cookies as $name => $value) $pairs[] = $name . '=' . $value;
            $headers[] = 'Cookie: ' . implode('; ', $pairs);
        }
        if ($sendCsrf) $headers[] = 'X-CSRF-Token: ' . $csrf;
        $context = stream_context_create(['http' => [
            'method' => $method,
            'header' => implode("\r\n", $headers),
            'content' => $body ?? '',
            'ignore_errors' => true,
            'timeout' => 5,
        ]]);
        $response = file_get_contents($base . $path, false, $context);
        if ($response === false) throw new RuntimeException('API request failed: ' . $path);
        $status = 0;
        $responseHeaders = [];
        foreach ($http_response_header as $header) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $header, $matches)) $status = (int)$matches[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $header, $matches)) $cookies[$matches[1]] = $matches[2];
            $responseHeaders[] = $header;
        }
        $contentType = '';
        foreach ($responseHeaders as $header) {
            if (stripos($header, 'Content-Type: ') === 0) $contentType = trim(substr($header, 14));
        }
        $data = str_starts_with($contentType, 'application/json')
            ? json_decode($response, true, 512, JSON_THROW_ON_ERROR)
            : $response;
        if (is_array($data) && isset($data['csrf'])) $csrf = $data['csrf'];
        return ['status' => $status, 'headers' => $responseHeaders, 'data' => $data];
    };
    $multipart = static function (string $file, string $filename, string $mime): array {
        $boundary = '----avatar' . bin2hex(random_bytes(8));
        $body = '--' . $boundary . "\r\n"
            . 'Content-Disposition: form-data; name="file"; filename="' . $filename . '"' . "\r\n"
            . 'Content-Type: ' . $mime . "\r\n\r\n"
            . $file . "\r\n--" . $boundary . "--\r\n";
        return [$body, 'Content-Type: multipart/form-data; boundary=' . $boundary];
    };

    $equal('Avatar access requires authentication', $request('/account/avatar', 'GET', null, [], false)['status'], 401);
    $request('/session');
    $login = $request('/login', 'POST', json_encode(['email' => 'avatar@example.test', 'password' => $password], JSON_THROW_ON_ERROR), ['Content-Type: application/json']);
    $equal('Login succeeds', $login['status'], 200);
    $equal('New account starts without an avatar', $login['data']['user']['avatar_key'], null);
    $equal('Avatar upload requires CSRF', $request('/account/avatar', 'POST', '', [], false)['status'], 403);

    [$body, $contentType] = $multipart('not an image', 'avatar.png', 'image/png');
    $equal('Invalid image content is rejected', $request('/account/avatar', 'POST', $body, [$contentType])['status'], 422);

    $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', true);
    if (!is_string($png)) throw new RuntimeException('Could not create PNG test data');
    [$body, $contentType] = $multipart($png, 'avatar.png', 'image/png');
    $uploaded = $request('/account/avatar', 'POST', $body, [$contentType]);
    $equal('Valid image upload succeeds', $uploaded['status'], 200);
    $avatarKey = (string)$uploaded['data']['avatar_key'];
    $equal('Avatar storage key is random and restricted', preg_match('/\A[a-f0-9]{48}\.png\z/', $avatarKey), 1);
    $equal('Uploaded key saved to user profile', $db->query('SELECT avatar_key FROM users WHERE email = "avatar@example.test"')->fetchColumn(), $avatarKey);
    $equal('Session refresh includes avatar key', $request('/session')['data']['user']['avatar_key'], $avatarKey);

    $image = $request('/account/avatar?v=' . rawurlencode($avatarKey), 'GET', null, [], false);
    $equal('Own avatar returns image content', $image['status'], 200);
    $equal('Image response matches uploaded data', $image['data'], $png);
    $equal('Image response has correct MIME type', count(array_filter($image['headers'], static fn(string $header): bool => stripos($header, 'Content-Type: image/png') === 0)), 1);
    $equal('Image response disables MIME sniffing', count(array_filter($image['headers'], static fn(string $header): bool => stripos($header, 'X-Content-Type-Options: nosniff') === 0)), 1);

    [$body, $contentType] = $multipart($png, 'replacement.png', 'image/png');
    $replacement = $request('/account/avatar', 'POST', $body, [$contentType]);
    $equal('Replacing avatar succeeds', $replacement['status'], 200);
    $replacementKey = $replacement['data']['avatar_key'];
    $equal('Replacement rotates storage key', $replacementKey !== $avatarKey, true);
    $equal('Old avatar file is removed', is_file($directory . '/storage/avatars/' . $avatarKey), false);

    $removed = $request('/account/avatar', 'DELETE', '{}', ['Content-Type: application/json']);
    $equal('Avatar removal succeeds', $removed['status'], 200);
    $equal('Removed avatar key is null', $removed['data']['avatar_key'], null);
    $equal('Removed avatar is cleared from user profile', $db->query('SELECT avatar_key FROM users WHERE email = "avatar@example.test"')->fetchColumn(), null);
    $equal('Removed avatar file is deleted', is_file($directory . '/storage/avatars/' . $replacementKey), false);
    $equal('Removed avatar cannot be fetched', $request('/account/avatar', 'GET', null, [], false)['status'], 404);

    echo $checks . " account avatar API regression checks passed.\n";
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $files = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($files as $file) {
        $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
    }
    rmdir($directory);
}
