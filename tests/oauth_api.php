<?php
declare(strict_types=1);

$directory = sys_get_temp_dir() . '/fewo-oauth-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
$server = null;
$db = null;
$checks = 0;
try {
    $db = new PDO('sqlite:' . $directory . '/database.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $db->exec('PRAGMA foreign_keys = ON');
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        if (basename($migration) === '010_google_login_emails.sqlite.sql') {
            $db->exec("INSERT INTO users (id, email, password_hash, name) VALUES (1, 'migration@example.test', '', 'Migration')");
            $db->exec("INSERT INTO oauth_accounts (user_id, provider, subject) VALUES (1, 'google', 'existing-subject')");
        }
        $db->exec((string)file_get_contents($migration));
    }
    $equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
        if ($actual !== $expected) {
            throw new RuntimeException($label . ': expected ' . json_encode($expected) . ', got ' . json_encode($actual));
        }
        $checks++;
    };
    $equal('Migration preserves subject links', $db->query('SELECT subject FROM oauth_accounts')->fetchColumn(), 'existing-subject');
    $db->exec('DELETE FROM users');
    $equal('Migration preserves cascading deletion', (int)$db->query('SELECT COUNT(*) FROM oauth_accounts')->fetchColumn(), 0);

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    if ($socket === false) {
        throw new RuntimeException($error);
    }
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $base = 'http://' . $address . '/pr-17';
    $serverEnvironment = array_merge(getenv(), [
        'DB_DRIVER' => 'sqlite', 'DB_DATABASE' => $directory . '/database.sqlite',
        'APP_URL' => $base, 'APP_ENV' => 'local', 'APP_STORAGE_PATH' => $directory . '/application-storage',
        'ADMIN_REGISTRATION_CODE' => 'test-admin-code',
        'APP_MAIL_FROM' => 'dashboard@example.test', 'TURNSTILE_SITE_KEY' => 'test-site-key', 'TURNSTILE_SECRET_KEY' => 'test-secret-key',
        'GOOGLE_CLIENT_ID' => 'test-client', 'GOOGLE_CLIENT_SECRET' => 'test-secret', 'XDEBUG_MODE' => 'off',
        'MICROSOFT_CLIENT_ID' => 'test-client', 'MICROSOFT_CLIENT_SECRET' => 'test-secret',
    ]);
    $serverCommand = [PHP_BINARY, '-d', 'sendmail_path=/usr/bin/tee ' . escapeshellarg($directory . '/mail.log'), '-S', $address, __DIR__ . '/fixtures/oauth_router.php'];
    $startServer = static function () use (&$server, $address, $directory, $serverCommand, $serverEnvironment): void {
        $server = proc_open(
            $serverCommand,
            [0 => ['pipe', 'r'], 1 => ['file', $directory . '/server.log', 'a'], 2 => ['file', $directory . '/server.log', 'a']],
            $pipes,
            null,
            $serverEnvironment
        );
        if (!is_resource($server)) throw new RuntimeException('Could not start OAuth API server');
        fclose($pipes[0]);
        for ($attempt = 0; $attempt < 100; $attempt++) {
            $connection = @stream_socket_client('tcp://' . $address, $errno, $error, 0.1);
            if ($connection !== false) {
                fclose($connection);
                return;
            }
            usleep(20000);
        }
        throw new RuntimeException('OAuth API server did not become ready');
    };
    $stopServer = static function () use (&$server): void {
        if (is_resource($server)) {
            proc_terminate($server);
            proc_close($server);
            $server = null;
        }
    };
    $startServer();
    $cookies = [];
    $setCookies = [];
    $csrf = '';
    $requestCount = 0;
    $request = static function (string $path, string $method = 'GET', ?array $body = null, bool $sendCsrf = true, ?string $clientIp = null) use ($base, &$cookies, &$setCookies, &$csrf, &$requestCount): array {
        $headers = ['Content-Type: application/json'];
        $clientIp ??= '192.0.2.' . (++$requestCount);
        $headers[] = 'X-Test-Client-IP: ' . $clientIp;
        if ($cookies) {
            $pairs = [];
            foreach ($cookies as $name => $value) {
                $pairs[] = $name . '=' . $value;
            }
            $headers[] = 'Cookie: ' . implode('; ', $pairs);
        }
        if ($sendCsrf) {
            $headers[] = 'X-CSRF-Token: ' . $csrf;
        }
        $context = stream_context_create(['http' => [
            'method' => $method, 'header' => implode("\r\n", $headers),
            'content' => $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR),
            'follow_location' => 0, 'ignore_errors' => true, 'timeout' => 5,
        ]]);
        $response = file_get_contents($base . '/api' . $path, false, $context);
        if ($response === false) {
            throw new RuntimeException('API request failed: ' . $path);
        }
        $status = 0;
        $location = '';
        foreach ($http_response_header as $header) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $header, $matches)) $status = (int)$matches[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $header, $matches)) {
                $cookies[$matches[1]] = $matches[2];
                $setCookies[$matches[1]] = $header;
            }
            if (stripos($header, 'Location: ') === 0) $location = substr($header, 10);
        }
        $data = $response === '' ? [] : json_decode($response, true, 512, JSON_THROW_ON_ERROR);
        if (isset($data['csrf'])) $csrf = $data['csrf'];
        return ['status' => $status, 'location' => $location, 'data' => $data];
    };
    $oauth = static function (array $profile, ?string $code = null, string $provider = 'google', bool $acknowledge = true, bool $registering = false, ?string $view = null) use ($request, $equal, $base): array {
        if ($provider === 'google' && $registering && $acknowledge) {
            $request('/oauth/acknowledgements', 'POST', ['privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha']);
        }
        $query = array_filter(['intent' => $registering ? 'register' : null, 'view' => $view], static fn(?string $value): bool => $value !== null);
        $start = $request('/oauth/' . $provider . '/start' . ($query ? '?' . http_build_query($query) : ''));
        $equal('OAuth starts with redirect', $start['status'], 302);
        parse_str(parse_url($start['location'], PHP_URL_QUERY), $parameters);
        $equal('PR callback URL', $parameters['redirect_uri'], $base . '/api/oauth/' . $provider . '/callback');
        $equal('PKCE enabled', $parameters['code_challenge_method'], 'S256');
        $code ??= base64_encode(json_encode($profile, JSON_THROW_ON_ERROR));
        return $request('/oauth/' . $provider . '/callback?' . http_build_query(['state' => $parameters['state'], 'code' => $code]));
    };
    $profile = static fn(string $email, string $subject): array => ['email' => $email, 'sub' => $subject, 'email_verified' => true, 'name' => 'Google Name'];
    $equal('Session endpoint ready', $request('/session')['status'], 200);
    $authConfig = $request('/auth/config')['data'];
    $equal('Turnstile site key is available to the registration form', $authConfig['turnstile_site_key'], 'test-site-key');
    for ($attempt = 0; $attempt < 5; $attempt++) {
        $equal('Registration attempts within rate limit are processed', $request('/register', 'POST', [], true, '192.0.2.240')['status'], 422);
    }
    $equal('Sixth registration attempt from an IP is rate limited', $request('/register', 'POST', [], true, '192.0.2.240')['status'], 429);
    $equal('Missing CAPTCHA is rejected', $request('/register', 'POST', ['privacy_policy_accepted' => true, 'usage_notice_accepted' => true])['status'], 422);
    $equal('Compromised password is rejected', $request('/register', 'POST', [
        'name' => 'Compromised', 'email' => 'compromised@example.test', 'password' => 'CompromisedPassword!',
        'password_confirmation' => 'CompromisedPassword!', 'privacy_policy_accepted' => true,
        'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha',
    ])['status'], 422);
    $equal('OAuth acknowledgement requires both confirmations', $request('/oauth/acknowledgements', 'POST', ['privacy_policy_accepted' => true])['status'], 422);
    $equal('Missing OAuth state rejected', $request('/oauth/google/callback?state=wrong&code=wrong')['location'], $base . '/?oauth=failed&reason=session_invalid');
    $equal('Google cannot bootstrap admin', $oauth($profile('admin@example.test', 'admin'))['location'], $base . '/?oauth=failed&reason=admin_setup_required');
    $equal('Bootstrap failure creates no account', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn(), 0);
    $password = 'DashboardPassword123!';
    $registration = ['name' => 'Admin', 'email' => 'admin@example.test', 'password' => $password, 'password_confirmation' => $password, 'registration_code' => 'test-admin-code', 'privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha'];
    $equal('Registration requires privacy acknowledgement', $request('/register', 'POST', array_diff_key($registration, ['privacy_policy_accepted' => true]))['status'], 422);
    $equal('Registration requires usage notice acknowledgement', $request('/register', 'POST', array_diff_key($registration, ['usage_notice_accepted' => true]))['status'], 422);
    $equal('False privacy acknowledgement rejected', $request('/register', 'POST', array_replace($registration, ['privacy_policy_accepted' => false]))['status'], 422);
    $equal('False usage notice acknowledgement rejected', $request('/register', 'POST', array_replace($registration, ['usage_notice_accepted' => false]))['status'], 422);
    $equal('Password registration confirmation required', $request('/register', 'POST', array_diff_key($registration, ['password_confirmation' => true]))['status'], 422);
    $equal('Mismatched registration passwords rejected', $request('/register', 'POST', array_replace($registration, ['password_confirmation' => 'AnotherPassword123!']))['status'], 422);
    $equal('Password registration requires bootstrap code', $request('/register', 'POST', array_replace($registration, ['registration_code' => 'wrong']))['status'], 403);
    $admin = $request('/register', 'POST', $registration);
    $equal('Password admin registration preserved', $admin['status'], 201);
    $adminId = (int)$db->query("SELECT id FROM users WHERE email = 'admin@example.test'")->fetchColumn();
    $equal('Password registration does not start a session', $admin['data']['user'] ?? null, null);
    $equal('Password registration is pending verification', $db->query('SELECT account_status FROM users WHERE id = ' . $adminId)->fetchColumn(), 'pending');
    $equal('Password registration stores an unverified email', $db->query('SELECT email_verified_at FROM users WHERE id = ' . $adminId)->fetchColumn(), null);
    $equal('Unverified password account cannot log in', $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password])['status'], 403);
    $resend = $request('/email-verification/resend', 'POST', ['email' => 'admin@example.test', 'captcha_token' => 'valid-captcha']);
    $equal('Verification resend avoids confirming account existence', $resend['data']['message'], 'Falls ein unbestätigtes Konto zu dieser Adresse besteht, wurde ein neuer Bestätigungslink versendet.');
    $equal('Resend rotates the previous verification token', (int)$db->query('SELECT COUNT(*) FROM email_verification_tokens WHERE user_id = ' . $adminId)->fetchColumn(), 2);
    $request('/email-verification/resend', 'POST', ['email' => 'admin@example.test', 'captcha_token' => 'valid-captcha']);
    $equal('Daily verification resend cap allows only two re-sends', (int)$db->query('SELECT COUNT(*) FROM email_verification_tokens WHERE user_id = ' . $adminId)->fetchColumn(), 3);
    $request('/email-verification/resend', 'POST', ['email' => 'admin@example.test', 'captcha_token' => 'valid-captcha']);
    $equal('Verification resend cap prevents more than three daily emails', (int)$db->query('SELECT COUNT(*) FROM email_verification_tokens WHERE user_id = ' . $adminId)->fetchColumn(), 3);
    $verificationToken = str_repeat('a', 43);
    $db->prepare('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
        ->execute([$adminId, hash('sha256', $verificationToken), date('Y-m-d H:i:s', time() + 3600)]);
    $verification = $request('/email-verification/confirm?token=' . $verificationToken);
    $equal('Email verification redirects to success', $verification['location'], $base . '/?email_verified=1');
    $equal('Verification activates password account', $db->query('SELECT account_status FROM users WHERE id = ' . $adminId)->fetchColumn(), 'active');
    $equal('Verification marks email confirmed', $db->query('SELECT email_verified_at IS NOT NULL FROM users WHERE id = ' . $adminId)->fetchColumn(), 1);
    $equal('Verification token is one-time', $request('/email-verification/confirm?token=' . $verificationToken)['location'], $base . '/?email_verified=0');
    $expiredToken = str_repeat('b', 43);
    $db->prepare('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
        ->execute([$adminId, hash('sha256', $expiredToken), date('Y-m-d H:i:s', time() - 60)]);
    $equal('Expired verification token is rejected', $request('/email-verification/confirm?token=' . $expiredToken)['location'], $base . '/?email_verified=0');
    $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password]);
    $metrics = $request('/admin/registration-metrics')['data']['events'];
    $equal('Registration security metrics expose attempt counts to admins', $metrics['registration_attempt'] > 0, true);
    $googleProofPassword = 'GoogleProofPassword123!';
    $googleProof = $request('/register', 'POST', [
        'name' => 'Google proof', 'email' => 'google-proof@example.test',
        'password' => $googleProofPassword, 'password_confirmation' => $googleProofPassword,
        'privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha',
    ]);
    $equal('Password account remains pending until verified', $googleProof['status'], 201);
    $googleProofId = (int)$db->query("SELECT id FROM users WHERE email = 'google-proof@example.test'")->fetchColumn();
    $equal('Google identity with verified matching email confirms pending account', $oauth($profile('google-proof@example.test', 'google-proof'))['location'], $base . '/');
    $equal('Google confirmation activates pending account', $db->query('SELECT account_status FROM users WHERE id = ' . $googleProofId)->fetchColumn(), 'active');
    $equal('Google confirmation verifies matching email', (int)$db->query('SELECT email_verified_at IS NOT NULL FROM users WHERE id = ' . $googleProofId)->fetchColumn(), 1);
    $db->prepare('DELETE FROM users WHERE id = ?')->execute([$googleProofId]);
    $cookies = [];
    $request('/session');
    $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password]);
    $equal('Login session cookie persists for 90 days', preg_match('/Max-Age=7776000/i', implode("\n", array_values($setCookies))), 1);
    $sessionCookieName = 'fewodashboard_' . substr(hash('sha256', '/pr-17'), 0, 12);
    $rememberCookieName = 'fewodashboard_remember_' . substr(hash('sha256', '/pr-17'), 0, 12);
    $equal('Login issues a remember-me cookie', preg_match('/^[a-f0-9]{64}$/', $cookies[$rememberCookieName] ?? ''), 1);
    $rememberHeader = $setCookies[$rememberCookieName];
    $equal('Remember-me cookie lasts 90 days', preg_match('/Max-Age=7776000/i', $rememberHeader), 1);
    $equal('Remember-me cookie is HttpOnly', preg_match('/;\s*HttpOnly/i', $rememberHeader), 1);
    $equal('Remember-me cookie uses SameSite=Lax', preg_match('/;\s*SameSite=Lax/i', $rememberHeader), 1);
    $equal('Remember-me cookie is scoped to the preview path', preg_match('#;\s*path=/pr-17/#i', $rememberHeader), 1);
    $rememberToken = $cookies[$rememberCookieName];
    $equal('Only the token hash is stored', (int)$db->query('SELECT COUNT(*) FROM user_tokens WHERE token_hash = ' . $db->quote(hash('sha256', $rememberToken)) . ' AND user_id = ' . (int)$adminId)->fetchColumn(), 1);
    $equal('Plain token is not stored', (int)$db->query('SELECT COUNT(*) FROM user_tokens WHERE token_hash = ' . $db->quote($rememberToken))->fetchColumn(), 0);
    unset($cookies[$rememberCookieName]);
    $stopServer();
    $startServer();
    $equal('PHP session survives server restart in APP_STORAGE_PATH', $request('/dashboard')['status'], 200);
    $cookies[$rememberCookieName] = $rememberToken;
    unset($cookies[$sessionCookieName]);
    $equal('Lost PHP session is restored from the remember-me cookie', $request('/session')['data']['user']['id'] ?? null, $adminId);
    $equal('Restored session issues a fresh session cookie', isset($cookies[$sessionCookieName]), true);
    $staleCsrf = $csrf;
    unset($cookies[$sessionCookieName]);
    $csrf = $staleCsrf;
    $staleWrite = $request('/settings', 'PUT', ['registration_enabled' => true]);
    $equal('Write after restore with stale CSRF asks for a new token', [$staleWrite['status'], $staleWrite['data']['code'] ?? null], [403, 'csrf_invalid']);
    $request('/session');
    $equal('Restored session works with the refreshed CSRF token', $request('/settings', 'PUT', ['registration_enabled' => true])['status'], 200);
    $db->exec('UPDATE user_tokens SET expires_at = ' . $db->quote(date('Y-m-d H:i:s', time() + 3600)) . ' WHERE user_id = ' . (int)$adminId);
    $request('/session');
    $equal('Active remember-me token is extended to 90 days', strtotime((string)$db->query('SELECT expires_at FROM user_tokens WHERE user_id = ' . (int)$adminId)->fetchColumn()) > time() + 89 * 86400, true);
    $equal('Extended token keeps the same cookie value', $cookies[$rememberCookieName], $rememberToken);
    $db->exec('UPDATE user_tokens SET expires_at = ' . $db->quote(date('Y-m-d H:i:s', time() - 60)) . ' WHERE user_id = ' . (int)$adminId);
    unset($cookies[$sessionCookieName]);
    $equal('Expired remember-me token does not restore a session', $request('/session')['data']['user'], null);
    $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password]);
    $db->exec('UPDATE users SET session_version = session_version + 1 WHERE id = ' . (int)$adminId);
    unset($cookies[$sessionCookieName]);
    $equal('Session-version change revokes remember-me tokens', $request('/session')['data']['user'], null);
    $equal('Revoked remember-me token is deleted', (int)$db->query('SELECT COUNT(*) FROM user_tokens WHERE user_id = ' . (int)$adminId)->fetchColumn(), 0);
    $db->exec('UPDATE users SET session_version = 0 WHERE id = ' . (int)$adminId);
    $request('/session');
    $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password]);
    $db->exec("UPDATE users SET account_status = 'disabled' WHERE id = " . (int)$adminId);
    unset($cookies[$sessionCookieName]);
    $equal('Disabled account is not restored from the remember-me cookie', $request('/session')['data']['user'], null);
    $db->exec("UPDATE users SET account_status = 'active' WHERE id = " . (int)$adminId);
    $request('/session');
    $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password]);
    $request('/session');
    $loggedOutToken = $cookies[$rememberCookieName];
    $equal('Logout succeeds', $request('/logout', 'POST', [])['status'], 200);
    $equal('Logout deletes the remember-me token', (int)$db->query('SELECT COUNT(*) FROM user_tokens WHERE token_hash = ' . $db->quote(hash('sha256', $loggedOutToken)))->fetchColumn(), 0);
    $equal('Logout clears the remember-me cookie', preg_match('/expires=Thu, 01[- ]Jan[- ]1970|Max-Age=0/i', $setCookies[$rememberCookieName]), 1);
    $cookies = [$rememberCookieName => $loggedOutToken];
    $equal('Logged-out token cannot restore a session', $request('/session')['data']['user'], null);
    $cookies = [];
    $request('/session');
    $googleCredential = static fn(array $claims): string => 'aGVhZGVy.' . rtrim(strtr(base64_encode(json_encode($claims, JSON_THROW_ON_ERROR)), '+/', '-_'), '=') . '.c2lnbmF0dXJl';
    $gisPost = static function (array $fields, ?string $csrfCookie) use ($base, &$cookies, &$setCookies): array {
        $jar = $cookies + ($csrfCookie === null ? [] : ['g_csrf_token' => $csrfCookie]);
        $pairs = [];
        foreach ($jar as $name => $value) $pairs[] = $name . '=' . $value;
        $context = stream_context_create(['http' => [
            'method' => 'POST', 'header' => "Content-Type: application/x-www-form-urlencoded\r\nCookie: " . implode('; ', $pairs),
            'content' => http_build_query($fields), 'follow_location' => 0, 'ignore_errors' => true, 'timeout' => 5,
        ]]);
        file_get_contents($base . '/api/login_callback.php', false, $context);
        $status = 0;
        $location = '';
        foreach ($http_response_header as $header) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $header, $matches)) $status = (int)$matches[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $header, $matches)) {
                $cookies[$matches[1]] = $matches[2];
                $setCookies[$matches[1]] = $header;
            }
            if (stripos($header, 'Location: ') === 0) $location = substr($header, 10);
        }
        return ['status' => $status, 'location' => $location];
    };
    $gisClaims = ['iss' => 'https://accounts.google.com', 'aud' => 'test-client', 'exp' => time() + 300, 'sub' => 'gis-admin', 'email' => 'admin@example.test', 'email_verified' => 'true', 'name' => 'Admin'];
    $equal('Auth config exposes the GIS redirect login URI', $request('/auth/config')['data']['google_identity'], ['client_id' => 'test-client', 'login_uri' => $base . '/api/login_callback.php']);
    $equal('GIS callback requires the Google CSRF double-submit cookie', $gisPost(['credential' => $googleCredential($gisClaims), 'g_csrf_token' => 'gis-csrf'], null)['location'], $base . '/?oauth=failed&reason=session_invalid');
    $equal('GIS callback rejects a mismatching Google CSRF value', $gisPost(['credential' => $googleCredential($gisClaims), 'g_csrf_token' => 'gis-csrf'], 'other')['location'], $base . '/?oauth=failed&reason=session_invalid');
    $equal('GIS callback rejects tokens for another client', $gisPost(['credential' => $googleCredential(array_replace($gisClaims, ['aud' => 'other-client'])), 'g_csrf_token' => 'gis-csrf'], 'gis-csrf')['location'], $base . '/?oauth=failed&reason=profile_invalid');
    $equal('GIS callback rejects expired tokens', $gisPost(['credential' => $googleCredential(array_replace($gisClaims, ['exp' => time() - 1])), 'g_csrf_token' => 'gis-csrf'], 'gis-csrf')['location'], $base . '/?oauth=failed&reason=profile_invalid');
    $equal('GIS callback rejects unverified email addresses', $gisPost(['credential' => $googleCredential(array_replace($gisClaims, ['email_verified' => 'false'])), 'g_csrf_token' => 'gis-csrf'], 'gis-csrf')['location'], $base . '/?oauth=failed&reason=profile_invalid');
    $equal('GIS callback does not create unknown accounts', $gisPost(['credential' => $googleCredential(array_replace($gisClaims, ['sub' => 'gis-new', 'email' => 'gis-new@example.test'])), 'g_csrf_token' => 'gis-csrf'], 'gis-csrf')['location'], $base . '/?oauth=failed&reason=registration_required');
    $gisLogin = $gisPost(['credential' => $googleCredential($gisClaims), 'g_csrf_token' => 'gis-csrf'], 'gis-csrf');
    $equal('GIS callback redirects into the app', [$gisLogin['status'], $gisLogin['location']], [303, $base . '/']);
    $equal('GIS login links the Google subject', (int)$db->query("SELECT user_id FROM oauth_accounts WHERE provider = 'google' AND subject = 'gis-admin'")->fetchColumn(), $adminId);
    $equal('GIS login issues a remember-me token', (int)$db->query('SELECT COUNT(*) FROM user_tokens WHERE token_hash = ' . $db->quote(hash('sha256', $cookies[$rememberCookieName] ?? '')))->fetchColumn(), 1);
    $equal('GIS login starts an authenticated session', $request('/session')['data']['user']['id'] ?? null, $adminId);
    unset($cookies[$sessionCookieName]);
    $equal('GIS login survives PHP session loss', $request('/session')['data']['user']['id'] ?? null, $adminId);
    $acknowledgements = $db->query('SELECT privacy_policy_accepted_at, usage_notice_accepted_at FROM users WHERE id = ' . (int)$adminId)->fetch();
    $equal('Privacy acknowledgement timestamp stored', $acknowledgements['privacy_policy_accepted_at'] !== null, true);
    $equal('Usage notice acknowledgement timestamp stored', $acknowledgements['usage_notice_accepted_at'] !== null, true);
    $equal('New registrations enabled by default', $request('/auth/config')['data']['registration_enabled'], true);
    $equal('Admin can disable registrations', $request('/settings', 'PUT', ['registration_enabled' => false])['data']['registration_enabled'], false);
    $equal('Disabled registration reflected in public auth config', $request('/auth/config')['data']['registration_enabled'], false);
    $blockedRegistration = ['name' => 'Blocked', 'email' => 'blocked@example.test', 'password' => $password, 'password_confirmation' => $password, 'privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha'];
    $equal('Password registration blocked by admin setting', $request('/register', 'POST', $blockedRegistration)['status'], 403);
    $equal('Blocked password registration creates no account', (int)$db->query("SELECT COUNT(*) FROM users WHERE email = 'blocked@example.test'")->fetchColumn(), 0);
    $equal('Google registration blocked by admin setting', $oauth($profile('blocked-google@example.test', 'blocked-google'), null, 'google', true, true)['location'], $base . '/?oauth=failed&reason=registration_disabled');
    $equal('Blocked Google registration creates no account', (int)$db->query("SELECT COUNT(*) FROM users WHERE email = 'blocked-google@example.test'")->fetchColumn(), 0);
    $equal('Admin can re-enable registrations', $request('/settings', 'PUT', ['registration_enabled' => true])['data']['registration_enabled'], true);
    $equal('Google registration start requires legal acknowledgement', $request('/oauth/google/start?intent=register')['status'], 422);
    $equal('Google login cannot create an account', $oauth($profile('new-google@example.test', 'new-google'), null, 'google', false)['location'], $base . '/?oauth=failed&reason=registration_required');
    $equal('Rejected Google registration creates no account', (int)$db->query("SELECT COUNT(*) FROM users WHERE email = 'new-google@example.test'")->fetchColumn(), 0);
    $request('/session');
    $changePassword = [
        'current_password' => $password,
        'password' => 'NewDashboardPassword123!',
        'password_confirmation' => 'NewDashboardPassword123!',
    ];
    $equal('Password change requires matching new passwords', $request('/account/password', 'PUT', array_replace($changePassword, ['password_confirmation' => 'DifferentPassword123!']))['status'], 422);
    $equal('Password change verifies current password', $request('/account/password', 'PUT', array_replace($changePassword, ['current_password' => 'wrong']))['status'], 403);
    $passwordChangeEndpoint = 'https://fcm.googleapis.com/fcm/send/password-change';
    $db->prepare('INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?, ?, ?, ?, ?)')
        ->execute([$adminId, $passwordChangeEndpoint, hash('sha256', $passwordChangeEndpoint), 'test-key', 'test-auth']);
    $equal('Password change succeeds', $request('/account/password', 'PUT', $changePassword)['status'], 200);
    $changedHash = $db->query('SELECT password_hash FROM users WHERE id = ' . (int)$adminId)->fetchColumn();
    $equal('New password stored', password_verify($changePassword['password'], $changedHash), true);
    $equal('Old password removed', password_verify($password, $changedHash), false);
    $equal('Password change increments session version', (int)$db->query('SELECT session_version FROM users WHERE id = ' . (int)$adminId)->fetchColumn(), 1);
    $equal('Password change revokes all push subscriptions', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions WHERE user_id = ' . (int)$adminId)->fetchColumn(), 0);
    $equal('Password change keeps current session active', $request('/session')['data']['user']['id'], $adminId);
    $password = $changePassword['password'];
    $alias = ['google_login_email' => 'Extra@Googlemail.com', 'password' => $password];
    $equal('Alias update requires CSRF', $request('/account/google-email', 'PUT', $alias, false)['status'], 403);
    $equal('Alias update requires password', $request('/account/google-email', 'PUT', array_replace($alias, ['password' => 'wrong']))['status'], 403);
    $equal('Invalid email rejected', $request('/account/google-email', 'PUT', array_replace($alias, ['google_login_email' => 'invalid']))['status'], 422);
    $equal('Alias saved and normalized', $request('/account/google-email', 'PUT', $alias)['data']['google_login_email'], 'extra@googlemail.com');
    $equal('Own alias returned', $request('/account/google-email')['data']['google_login_email'], 'extra@googlemail.com');
    $equal('Alias cannot be registered as separate password account', $request('/register', 'POST', ['name' => 'Duplicate', 'email' => 'extra@googlemail.com', 'password' => $password, 'password_confirmation' => $password, 'privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha'])['status'], 409);
    $subscription = $db->prepare('INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?, ?, ?, ?, ?)');
    $logoutEndpoint = 'https://fcm.googleapis.com/fcm/send/current-device';
    $otherDeviceEndpoint = 'https://fcm.googleapis.com/fcm/send/other-device';
    $subscription->execute([$adminId, $logoutEndpoint, hash('sha256', $logoutEndpoint), 'test-key', 'test-auth']);
    $subscription->execute([$adminId, $otherDeviceEndpoint, hash('sha256', $otherDeviceEndpoint), 'test-key', 'test-auth']);
    $request('/logout', 'POST', ['push_endpoint' => $logoutEndpoint]);
    $equal('Logout deletes the current device push subscription', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions WHERE endpoint_hash = ' . $db->quote(hash('sha256', $logoutEndpoint)))->fetchColumn(), 0);
    $equal('Logout preserves another device push subscription', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions WHERE endpoint_hash = ' . $db->quote(hash('sha256', $otherDeviceEndpoint)))->fetchColumn(), 1);
    $cookies = [];
    $request('/session');
    $equal('Additional address login succeeds', $oauth($profile('extra@googlemail.com', 'extra'))['location'], $base . '/');
    $equal('OAuth restores validated shared menu destination', $oauth($profile('extra@googlemail.com', 'extra'), null, 'google', true, false, 'documents')['location'], $base . '/?view=documents');
    $equal('OAuth rejects unvalidated shared menu destination', $oauth($profile('extra@googlemail.com', 'extra'), null, 'google', true, false, '//evil.example')['location'], $base . '/');
    $equal('Additional address logs into original account', $request('/session')['data']['user']['id'], $adminId);
    $equal('Primary address also logs in', $oauth($profile('admin@example.test', 'primary'))['location'], $base . '/');
    $equal('Both Google identities linked', (int)$db->query("SELECT COUNT(*) FROM oauth_accounts WHERE provider = 'google'")->fetchColumn(), 2);
    $request('/settings', 'PUT', ['registration_enabled' => false]);
    $equal('Existing Google login works while registration is disabled', $oauth($profile('extra@googlemail.com', 'extra'))['location'], $base . '/');
    $request('/settings', 'PUT', ['registration_enabled' => true]);
    $equal('Repeat login succeeds without duplicate link', $oauth($profile('extra@googlemail.com', 'extra'))['location'], $base . '/');
    $equal('Both addresses retain original account', $request('/session')['data']['user']['id'], $adminId);
    $request('/session');
    $equal('Unchanged alias save succeeds', $request('/account/google-email', 'PUT', $alias)['status'], 200);
    $equal('Unchanged alias preserves links', (int)$db->query("SELECT COUNT(*) FROM oauth_accounts WHERE provider = 'google'")->fetchColumn(), 2);
    $equal('Microsoft primary login remains supported', $oauth($profile('admin@example.test', 'microsoft-admin'), null, 'microsoft')['location'], $base . '/');
    $request('/session');
    $equal('Alias replacement succeeds', $request('/account/google-email', 'PUT', ['google_login_email' => 'replacement@example.test', 'password' => $password])['status'], 200);
    $equal('Replacing alias revokes Google links', (int)$db->query("SELECT COUNT(*) FROM oauth_accounts WHERE provider = 'google'")->fetchColumn(), 0);
    $equal('Replacing alias preserves Microsoft link', (int)$db->query("SELECT COUNT(*) FROM oauth_accounts WHERE provider = 'microsoft'")->fetchColumn(), 1);
    $equal('Replacement address login succeeds', $oauth($profile('replacement@example.test', 'replacement'))['location'], $base . '/');
    $equal('Replacement logs into original account', $request('/session')['data']['user']['id'], $adminId);
    $equal('Restore original alias', $request('/account/google-email', 'PUT', $alias)['status'], 200);
    $equal('Primary address cannot be set as alias', $request('/account/google-email', 'PUT', ['google_login_email' => 'admin@example.test', 'password' => $password])['status'], 422);
    $equal('Alias removal succeeds', $request('/account/google-email', 'PUT', ['google_login_email' => '', 'password' => $password])['status'], 200);
    $equal('Old Google identities revoked', (int)$db->query("SELECT COUNT(*) FROM oauth_accounts WHERE provider = 'google'")->fetchColumn(), 0);
    $equal('Removed alias requires explicit registration', $oauth($profile('extra@googlemail.com', 'extra'), null, 'google', true, true)['location'], $base . '/');
    $pending = $request('/session')['data']['user'];
    $equal('Removed address gets new account', $pending['id'] !== $adminId, true);
    $equal('New Google account is active', $pending['account_status'], 'active');
    $equal('Google registration email is verified by the provider', $db->query('SELECT email_verified_at IS NOT NULL FROM users WHERE id = ' . (int)$pending['id'])->fetchColumn(), 1);
    $equal('New Google account has normal role', $pending['role'], 'user');
    $equal('New Google account has no tenants', $request('/tenants')['data']['tenants'], []);
    $equal('New Google account has no properties', $request('/properties')['data']['properties'], []);
    $equal('Active account can access empty dashboard', $request('/dashboard')['status'], 200);
    $equal('Google account still needs its own password to edit alias', $request('/account/google-email', 'PUT', $alias)['status'], 403);
    $equal('Google registration does not create memberships', (int)$db->query('SELECT COUNT(*) FROM tenant_memberships')->fetchColumn(), 0);
    $oauthAcknowledgements = $db->query('SELECT privacy_policy_accepted_at, usage_notice_accepted_at FROM users WHERE id = ' . (int)$pending['id'])->fetch();
    $equal('Google registration stores privacy acknowledgement', $oauthAcknowledgements['privacy_policy_accepted_at'] !== null, true);
    $equal('Google registration stores usage notice acknowledgement', $oauthAcknowledgements['usage_notice_accepted_at'] !== null, true);
    $hash = $db->query('SELECT password_hash FROM users WHERE id = ' . (int)$pending['id'])->fetchColumn();
    $equal('Google password is not empty', password_verify('', $hash), false);
    $equal('Google password is not the other account password', password_verify($password, $hash), false);
    $resetRequest = ['email' => 'extra@googlemail.com', 'captcha_token' => 'valid-captcha'];
    $equal('Password reset rejects missing CAPTCHA', $request('/password-reset', 'POST', ['email' => $resetRequest['email']])['status'], 422);
    $equal('Password reset rejects invalid CAPTCHA', $request('/password-reset', 'POST', array_replace($resetRequest, ['captcha_token' => 'invalid']))['status'], 422);
    $equal('Rejected CAPTCHA creates no reset token', (int)$db->query('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ' . (int)$pending['id'])->fetchColumn(), 0);
    $firstReset = $request('/password-reset', 'POST', $resetRequest);
    $equal('Password reset request succeeds', $firstReset['status'], 200);
    $resetMail = (string)file_get_contents($directory . '/mail.log');
    $equal('Reset email uses configured sender', str_contains($resetMail, "From: dashboard@example.test\r\n"), true);
    $equal('Reset email contains reset link', str_contains($resetMail, $base . '/?reset='), true);
    $originalReset = $db->query('SELECT id, token_hash, used_at FROM password_reset_tokens WHERE user_id = ' . (int)$pending['id'])->fetch();
    $equal('Password reset creates a token', is_array($originalReset), true);
    $repeatReset = $request('/password-reset', 'POST', ['email' => ' EXTRA@GOOGLEMAIL.COM ', 'captcha_token' => 'valid-captcha']);
    $equal('Throttled response remains generic', $repeatReset['data'], $firstReset['data']);
    $equal('Cooldown preserves the existing token', $db->query('SELECT id, token_hash, used_at FROM password_reset_tokens WHERE user_id = ' . (int)$pending['id'])->fetchAll(), [$originalReset]);
    $equal('Throttled request does not send an email', (string)file_get_contents($directory . '/mail.log'), $resetMail);
    $unknownReset = $request('/password-reset', 'POST', ['email' => 'unknown@example.test', 'captcha_token' => 'valid-captcha']);
    $equal('Unknown address response remains generic', $unknownReset['data'], $firstReset['data']);
    $equal('Unknown address does not send an email', (string)file_get_contents($directory . '/mail.log'), $resetMail);
    $equal('Other account can request a reset', $request('/password-reset', 'POST', ['email' => 'admin@example.test', 'captcha_token' => 'valid-captcha'])['data'], $firstReset['data']);
    $equal('Other account has its own cooldown', (int)$db->query('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ' . $adminId)->fetchColumn(), 1);
    $db->prepare('UPDATE password_reset_tokens SET created_at = ? WHERE id = ?')->execute([date('Y-m-d H:i:s', time() - 61), $originalReset['id']]);
    $equal('Reset can be requested after cooldown', $request('/password-reset', 'POST', $resetRequest)['status'], 200);
    $equal('A second token is created after cooldown', (int)$db->query('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ' . (int)$pending['id'])->fetchColumn(), 2);
    $db->exec('UPDATE password_reset_tokens SET created_at = ' . $db->quote(date('Y-m-d H:i:s', time() - 61)) . ' WHERE user_id = ' . (int)$pending['id']);
    $request('/password-reset', 'POST', $resetRequest);
    $db->exec('UPDATE password_reset_tokens SET created_at = ' . $db->quote(date('Y-m-d H:i:s', time() - 61)) . ' WHERE user_id = ' . (int)$pending['id']);
    $request('/password-reset', 'POST', $resetRequest);
    $equal('Existing 15-minute limit remains enforced', (int)$db->query('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ' . (int)$pending['id'])->fetchColumn(), 3);
    $token = str_repeat('a', 43);
    $resetEndpoint = 'https://fcm.googleapis.com/fcm/send/password-reset';
    $db->prepare('INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?, ?, ?, ?, ?)')
        ->execute([(int)$pending['id'], $resetEndpoint, hash('sha256', $resetEndpoint), 'test-key', 'test-auth']);
    $db->prepare('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)')->execute([$pending['id'], hash('sha256', $token), date('Y-m-d H:i:s', time() + 3600)]);
    $equal('Password reset requires matching passwords', $request('/password-reset/confirm', 'POST', ['token' => $token, 'password' => $password, 'password_confirmation' => 'DifferentPassword123!'])['status'], 422);
    $equal('Google account can set a password via reset', $request('/password-reset/confirm', 'POST', ['token' => $token, 'password' => $password, 'password_confirmation' => $password])['status'], 200);
    $equal('Password reset increments session version', (int)$db->query('SELECT session_version FROM users WHERE id = ' . (int)$pending['id'])->fetchColumn(), 1);
    $equal('Password reset revokes all push subscriptions', (int)$db->query('SELECT COUNT(*) FROM push_subscriptions WHERE user_id = ' . (int)$pending['id'])->fetchColumn(), 0);
    $equal('Password reset invalidates existing session', $request('/session')['data']['user'], null);
    $equal('Google account password login remains active', $request('/login', 'POST', ['email' => 'extra@googlemail.com', 'password' => $password])['data']['user']['account_status'], 'active');
    $request('/session');
    $equal('Unverified email rejected', $oauth(array_replace($profile('unverified@example.test', 'unverified'), ['email_verified' => false]))['location'], $base . '/?oauth=failed&reason=profile_invalid');
    $equal('Missing email verification rejected', $oauth(['email' => 'missing@example.test', 'sub' => 'missing'])['location'], $base . '/?oauth=failed&reason=profile_invalid');
    $equal('Token error explained', $oauth([], 'token-failed')['location'], $base . '/?oauth=failed&reason=token_failed');
    $equal('Microsoft still requires an existing account', $oauth($profile('microsoft-new@example.test', 'microsoft-new'), null, 'microsoft')['location'], $base . '/?oauth=failed&reason=account_missing');
    $db->exec("UPDATE users SET account_status = 'disabled' WHERE id = " . (int)$pending['id']);
    $equal('Disabled account rejected', $oauth($profile('extra@googlemail.com', 'extra'))['location'], $base . '/?oauth=failed&reason=account_disabled');
    $equal('Primary admin still logs in after alias removal', $oauth($profile('admin@example.test', 'primary'))['location'], $base . '/');
    $request('/session');
    $equal('Other primary address cannot be reserved', $request('/account/google-email', 'PUT', ['google_login_email' => 'extra@googlemail.com', 'password' => $password])['status'], 409);
    $equal('Primary email unchanged', $request('/account/google-email')['data']['email'], 'admin@example.test');
    $request('/logout', 'POST', []);
    $cookies = [];
    $request('/session');
    $equal('Anonymous logout remains successful', $request('/logout', 'POST', [])['status'], 200);
    $request('/session');
    $equal('Anonymous alias lookup rejected', $request('/account/google-email')['status'], 401);
    $regular = $request('/register', 'POST', ['name' => 'Regular', 'email' => 'regular@example.test', 'password' => $password, 'password_confirmation' => $password, 'privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha']);
    $equal('Normal registration waits for email verification', $db->query("SELECT account_status FROM users WHERE email = 'regular@example.test'")->fetchColumn(), 'pending');
    $equal('Registration does not create an authenticated session', $regular['data']['user'] ?? null, null);
    $regularId = (int)$db->query("SELECT id FROM users WHERE email = 'regular@example.test'")->fetchColumn();
    $db->prepare("UPDATE users SET account_status = 'active', email_verified_at = CURRENT_TIMESTAMP WHERE id = ?")->execute([$regularId]);
    $request('/login', 'POST', ['email' => 'regular@example.test', 'password' => $password]);
    $request('/session');
    $equal('Non-admin can save own alias', $request('/account/google-email', 'PUT', ['google_login_email' => 'regular-google@example.test', 'password' => $password])['status'], 200);
    $equal('Non-admin cannot access Gemini settings', $request('/settings')['status'], 403);
    $equal('Registration metrics are restricted to admins', $request('/admin/registration-metrics')['status'], 403);
    $equal('Non-admin cannot change registration setting', $request('/settings', 'PUT', ['registration_enabled' => false])['status'], 403);
    $equal('Non-admin alias does not change primary', $request('/account/google-email')['data']['email'], 'regular@example.test');
    $db->exec('UPDATE users SET session_version = session_version + 1 WHERE id = ' . (int)$regularId);
    $equal('Stale session cannot access protected API', $request('/tenants')['status'], 401);
    $request('/logout', 'POST', []);
    $request('/session');
    $request('/login', 'POST', ['email' => 'admin@example.test', 'password' => $password]);
    $request('/session');
    $equal('Another account alias cannot be reserved', $request('/account/google-email', 'PUT', ['google_login_email' => 'regular-google@example.test', 'password' => $password])['status'], 409);
    $equal('Primary password still works', $request('/login', 'POST', ['email' => 'regular@example.test', 'password' => $password])['status'], 200);
    echo "$checks OAuth API regression checks passed.\n";
} catch (Throwable $error) {
    if (is_file($directory . '/server.log')) {
        fwrite(STDERR, (string)file_get_contents($directory . '/server.log'));
    }
    throw $error;
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db = null;
    $files = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($files as $file) {
        $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
    }
    rmdir($directory);
}
