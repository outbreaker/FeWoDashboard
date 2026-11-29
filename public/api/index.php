<?php
declare(strict_types=1);

require __DIR__ . '/bootstrap.php';
require __DIR__ . '/invoice_ocr.php';
require __DIR__ . '/document_helpers.php';
require __DIR__ . '/finance_helpers.php';
require __DIR__ . '/tax_report.php';
require __DIR__ . '/travel_helpers.php';
require __DIR__ . '/oauth_helpers.php';
require __DIR__ . '/tenant_helpers.php';
require __DIR__ . '/audit_helpers.php';

header_remove('X-Powered-By');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$requestPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$appBasePath = '';
if (preg_match('#^(.*?)/api(?=/|$)#', $requestPath, $apiMatch) === 1) {
    $appBasePath = $apiMatch[1];
    $path = substr($requestPath, strlen($appBasePath) + 4);
} else {
    $path = $requestPath;
}
$path = rtrim($path, '/') ?: '/';
if ($appBasePath !== '') {
    session_name('fewodashboard_' . substr(hash('sha256', $appBasePath), 0, 12));
}
ini_set('session.use_strict_mode', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_samesite', 'Lax');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => $appBasePath === '' ? '/' : $appBasePath . '/',
    'secure' => getenv('APP_ENV') === 'production' || (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

function transaction_input_labels(array $input, array $existingLabels = []): ?array
{
    // The array takes precedence over the compatibility field when both are sent.
    if (array_key_exists('labels', $input)) {
        if (!is_array($input['labels']) || !array_is_list($input['labels']) || count($input['labels']) > 20) {
            throw new DomainException('Bitte höchstens 20 Labels als Liste angeben.', 422);
        }
        $values = $input['labels'];
    } elseif (array_key_exists('label', $input)) {
        $values = [$input['label']];
    } else {
        return null;
    }
    $labels = [];
    foreach ($values as $value) {
        if (!is_string($value) || mb_strlen($value) > 100) {
            throw new DomainException('Labels müssen Texte mit höchstens 100 Zeichen sein.', 422);
        }
        if ($value !== '' && preg_match('/[\s\p{Z}]/u', $value) && !in_array($value, $existingLabels, true)) {
            throw new DomainException('Neue Labels dürfen keine Leerzeichen enthalten.', 422);
        }
        if ($value !== '' && !in_array($value, $labels, true)) {
            $labels[] = $value;
        }
    }
    return $labels;
}

function replace_transaction_labels(PDO $db, int $transactionId, array $labels): void
{
    $db->prepare('DELETE FROM transaction_labels WHERE transaction_id = ?')->execute([$transactionId]);
    $insert = $db->prepare('INSERT INTO transaction_labels (transaction_id, label, position) VALUES (?, ?, ?)');
    foreach ($labels as $position => $label) {
        $insert->execute([$transactionId, $label, $position]);
    }
}

function calculate_afa(array $property, int $year): array
{
    $buildingPrice = array_key_exists('building_price', $property) && $property['building_price'] !== null
        ? (float)$property['building_price']
        : (float)$property['purchase_price'] * (float)$property['building_share'] / 100;
    $base = $buildingPrice;
    $annual = $base * (float)$property['depreciation_rate'] / 100;
    $purchaseYear = (int)substr((string)$property['purchase_date'], 0, 4);
    $purchaseMonth = (int)substr((string)$property['purchase_date'], 5, 2);
    $firstYear = $annual * (13 - $purchaseMonth) / 12;
    $elapsedYears = $year - $purchaseYear;
    $previous = $elapsedYears > 0 ? $firstYear + max(0, $elapsedYears - 1) * $annual : 0;
    $yearAfa = $elapsedYears === 0 ? $firstYear : $annual;
    $yearAfa = min($yearAfa, max(0, $base - $previous));
    $cumulative = min($base, $previous + $yearAfa);
    return [
        'annual_afa' => round($annual, 2),
        'year_afa' => round($yearAfa, 2),
        'cumulative_afa' => round($cumulative, 2),
        'remaining_depreciable' => round(max(0, $base - $cumulative), 2),
    ];
}

function require_admin(array $user): void
{
    if (($user['role'] ?? '') !== 'admin') {
        respond(['error' => 'Für diese Aktion ist eine Administratorberechtigung erforderlich.'], 403);
    }
}

function require_property_access(PDO $db, array $user, int $propertyId, string $permission = 'view'): void
{
    $property = $db->prepare('SELECT tenant_id FROM properties WHERE id = ?');
    $property->execute([$propertyId]);
    $tenantId = $property->fetchColumn();
    if ($tenantId === false) {
        respond(['error' => 'Ferienwohnung nicht gefunden.'], 404);
    }
    $selected = requested_tenant_id();
    if ($selected !== null && $selected !== (int)$tenantId) {
        respond(['error' => 'Die Ferienwohnung gehört nicht zum gewählten Mandanten.'], 403);
    }
    $tenant = tenant_access($db, $user, (int)$tenantId);
    if ($permission === 'edit' && $tenant['membership_role'] === 'viewer') {
        respond(['error' => 'Für diese Ferienwohnung wurde nur Lesezugriff erteilt.'], 403);
    }
}

if ($path === '/session' && $method === 'GET') {
    $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
    $sessionUser = $_SESSION['user'] ?? null;
    if (is_array($sessionUser)) {
        $storedSessionVersion = (int)($sessionUser['session_version'] ?? 0);
        $profile = database()->prepare('SELECT id, name, email, role, account_status, can_create_properties, avatar_key, session_version FROM users WHERE id = ?');
        $profile->execute([(int)$sessionUser['id']]);
        $sessionUser = $profile->fetch() ?: null;
        if ($sessionUser && $sessionUser['account_status'] !== 'disabled'
            && (int)$sessionUser['session_version'] === $storedSessionVersion) {
            $sessionVersion = (int)$sessionUser['session_version'];
            $sessionUser['id'] = (int)$sessionUser['id'];
            $sessionUser['can_create_properties'] = (bool)$sessionUser['can_create_properties'];
            unset($sessionUser['session_version']);
            $_SESSION['user'] = $sessionUser;
            $_SESSION['user']['session_version'] = $sessionVersion;
        } else {
            if ($sessionUser && (int)$sessionUser['session_version'] !== $storedSessionVersion) {
                session_regenerate_id(true);
            }
            $sessionUser = null;
            unset($_SESSION['user']);
        }
    }
    respond(['csrf' => $_SESSION['csrf'], 'user' => $sessionUser]);
}

if (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
    require_csrf();
}

if ($path === '/oauth/acknowledgements' && $method === 'POST') {
    $input = request_data();
    if (($input['privacy_policy_accepted'] ?? null) !== true || ($input['usage_notice_accepted'] ?? null) !== true) {
        respond(['error' => 'Bitte bestätigen Sie die Datenschutzerklärung und den Nutzungshinweis.'], 422);
    }
    $_SESSION['oauth_legal_acknowledgements'] = true;
    respond(['ok' => true]);
}

if ($path === '/oauth/providers' && $method === 'GET') {
    $providers = [];
    if (getenv('GOOGLE_CLIENT_ID') && getenv('GOOGLE_CLIENT_SECRET') && getenv('APP_URL')) {
        $providers[] = ['id' => 'google', 'name' => 'Google'];
    }
    if (getenv('MICROSOFT_CLIENT_ID') && getenv('MICROSOFT_CLIENT_SECRET') && getenv('APP_URL')) {
        $providers[] = ['id' => 'microsoft', 'name' => 'Microsoft'];
    }
    respond(['providers' => $providers]);
}

if (preg_match('#^/oauth/(google|microsoft)/start$#', $path, $matches) === 1 && $method === 'GET') {
    $provider = $matches[1];
    $intent = $_GET['intent'] ?? 'login';
    if (!in_array($intent, ['login', 'register'], true) || ($intent === 'register' && $provider !== 'google')) {
        respond(['error' => 'Ungültige OAuth-Aktion.'], 400);
    }
    if ($intent === 'register' && ($_SESSION['oauth_legal_acknowledgements'] ?? false) !== true) {
        respond(['error' => 'Bitte bestätigen Sie die Datenschutzerklärung und den Nutzungshinweis.'], 422);
    }
    unset($_SESSION['oauth_legal_acknowledgements']);
    $clientId = getenv(strtoupper($provider) . '_CLIENT_ID') ?: '';
    $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
    $clientSecret = getenv(strtoupper($provider) . '_CLIENT_SECRET') ?: '';
    if ($clientId === '' || $clientSecret === '' || $appUrl === '') {
        respond(['error' => 'Dieser Anmeldedienst ist nicht konfiguriert.'], 404);
    }
    $providerBase = $provider === 'google'
        ? ['authorize' => 'https://accounts.google.com/o/oauth2/v2/auth']
        : ['authorize' => 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'];
    $state = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $verifier = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
    $_SESSION['oauth_state'][$provider] = ['state' => $state, 'verifier' => $verifier, 'created_at' => time(), 'intent' => $intent];
    $callback = $appUrl . '/api/oauth/' . $provider . '/callback';
    $parameters = [
        'client_id' => $clientId,
        'response_type' => 'code',
        'redirect_uri' => $callback,
        'response_mode' => 'query',
        'scope' => 'openid profile email',
        'state' => $state,
        'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='),
        'code_challenge_method' => 'S256',
    ];
    header('Location: ' . $providerBase['authorize'] . '?' . http_build_query($parameters, '', '&', PHP_QUERY_RFC3986), true, 302);
    exit;
}

try {
    $db = database();

    if ($path === '/auth/config' && $method === 'GET') {
        $admins = (int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
        respond([
            'admin_setup_required' => $admins === 0,
            'admin_registration_available' => (getenv('ADMIN_REGISTRATION_CODE') ?: '') !== '',
            'registration_enabled' => $admins === 0 || registration_enabled($db),
        ]);
    }

    if (preg_match('#^/oauth/(google|microsoft)/callback$#', $path, $matches) === 1 && $method === 'GET') {
        $provider = $matches[1];
        $oauthState = $_SESSION['oauth_state'][$provider] ?? null;
        unset($_SESSION['oauth_state'][$provider]);
        $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
        $failure = static function (string $reason) use ($appUrl, $provider): never {
            error_log('OAuth ' . $provider . ' failed: ' . $reason);
            header('Location: ' . $appUrl . '/?oauth=failed&reason=' . rawurlencode($reason), true, 302);
            exit;
        };
        if (!is_array($oauthState) || !isset($_GET['state'], $_GET['code'])
            || !is_string($_GET['state']) || !hash_equals((string)$oauthState['state'], $_GET['state'])
            || time() - (int)$oauthState['created_at'] > 600 || $appUrl === '') {
            $failure('session_invalid');
        }
        $clientId = getenv(strtoupper($provider) . '_CLIENT_ID') ?: '';
        $clientSecret = getenv(strtoupper($provider) . '_CLIENT_SECRET') ?: '';
        $callback = $appUrl . '/api/oauth/' . $provider . '/callback';
        $tokenUrl = $provider === 'google'
            ? 'https://oauth2.googleapis.com/token'
            : 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
        $profileUrl = $provider === 'google'
            ? 'https://openidconnect.googleapis.com/v1/userinfo'
            : 'https://graph.microsoft.com/oidc/userinfo';
        $tokenContext = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/x-www-form-urlencoded\r\nAccept: application/json\r\n",
                'content' => http_build_query([
                    'client_id' => $clientId,
                    'client_secret' => $clientSecret,
                    'code' => (string)$_GET['code'],
                    'code_verifier' => (string)$oauthState['verifier'],
                    'grant_type' => 'authorization_code',
                    'redirect_uri' => $callback,
                ]),
                'timeout' => 10,
                'ignore_errors' => true,
            ],
            'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
        ]);
        $tokenResponse = @file_get_contents($tokenUrl, false, $tokenContext);
        $token = is_string($tokenResponse) ? json_decode($tokenResponse, true) : null;
        if (!is_array($token) || !isset($token['access_token'])) {
            $failure('token_failed');
        }
        $profileContext = stream_context_create([
            'http' => [
                'method' => 'GET',
                'header' => 'Authorization: Bearer ' . $token['access_token'] . "\r\nAccept: application/json\r\n",
                'timeout' => 10,
                'ignore_errors' => true,
            ],
            'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
        ]);
        $profileResponse = @file_get_contents($profileUrl, false, $profileContext);
        $profile = is_string($profileResponse) ? json_decode($profileResponse, true) : null;
        if (!is_array($profile) || !isset($profile['sub'], $profile['email'])
            || (isset($profile['email_verified']) && !$profile['email_verified'])
            || !filter_var($profile['email'], FILTER_VALIDATE_EMAIL)) {
            $failure('profile_invalid');
        }
        if ($provider === 'google') {
            $registering = ($oauthState['intent'] ?? 'login') === 'register';
            try {
                $oauthUser = google_login_user($db, $profile, $registering, $registering);
            } catch (DomainException $error) {
                $failure($error->getMessage());
            }
        } else {
            $lookup = $db->prepare('SELECT u.id, u.name, u.email, u.role, u.account_status, u.can_create_properties, u.avatar_key, u.session_version FROM oauth_accounts o JOIN users u ON u.id = o.user_id WHERE o.provider = ? AND o.subject = ?');
            $lookup->execute([$provider, (string)$profile['sub']]);
            $oauthUser = $lookup->fetch();
            if (!$oauthUser) {
                $emailLookup = $db->prepare('SELECT id, name, email, role, account_status, can_create_properties, avatar_key, session_version FROM users WHERE email = ?');
                $emailLookup->execute([strtolower((string)$profile['email'])]);
                $oauthUser = $emailLookup->fetch();
                if ($oauthUser && ($profile['email_verified'] ?? false) !== true) {
                    $failure('profile_invalid');
                }
                if (!$oauthUser) {
                    $failure('account_missing');
                }
                $link = $db->prepare('INSERT INTO oauth_accounts (user_id, provider, subject) VALUES (?, ?, ?)');
                $link->execute([(int)$oauthUser['id'], $provider, (string)$profile['sub']]);
            }
            if ($oauthUser['account_status'] === 'disabled') {
                $failure('account_disabled');
            }
        }
        session_regenerate_id(true);
        $oauthUser['id'] = (int)$oauthUser['id'];
        $oauthUser['can_create_properties'] = (bool)$oauthUser['can_create_properties'];
        $_SESSION['user'] = $oauthUser;
        header('Location: ' . $appUrl . '/', true, 302);
        exit;
    }

    if ($path === '/register' && $method === 'POST') {
        $input = request_data();
        if (($input['privacy_policy_accepted'] ?? null) !== true || ($input['usage_notice_accepted'] ?? null) !== true) {
            respond(['error' => 'Bitte bestätigen Sie die Datenschutzerklärung und den Nutzungshinweis.'], 422);
        }
        $name = trim((string)($input['name'] ?? ''));
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $password = (string)($input['password'] ?? '');
        $passwordConfirmation = $input['password_confirmation'] ?? null;
        if ($name === '' || mb_strlen($name) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || strlen($password) < 12 || strlen($password) > 200
            || !is_string($passwordConfirmation) || !hash_equals($password, $passwordConfirmation)) {
            respond(['error' => 'Bitte geben Sie einen Namen, eine gültige E-Mail-Adresse sowie zwei übereinstimmende Passworteingaben mit mindestens 12 Zeichen ein.'], 422);
        }
        $db->beginTransaction();
        try {
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            if (login_email_in_use($db, $email)) {
                $db->rollBack();
                respond(['error' => 'Für diese E-Mail-Adresse besteht bereits ein Konto.'], 409);
            }
            $adminCount = (int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
            if ($adminCount === 0) {
                $registrationCode = getenv('ADMIN_REGISTRATION_CODE') ?: '';
                if ($registrationCode === '' || !isset($input['registration_code'])
                    || !is_string($input['registration_code']) || !hash_equals($registrationCode, $input['registration_code'])) {
                    $db->rollBack();
                    respond(['error' => $registrationCode === '' ? 'Die Admin-Ersteinrichtung ist noch nicht konfiguriert.' : 'Der Registrierungscode ist ungültig.'], $registrationCode === '' ? 503 : 403);
                }
                $role = 'admin';
                $status = 'active';
                $canCreate = 1;
            } else {
                if (!registration_enabled($db)) {
                    $db->rollBack();
                    respond(['error' => 'Die Registrierung neuer Nutzer ist derzeit deaktiviert.'], 403);
                }
                $role = 'user';
                $status = 'active';
                $canCreate = 0;
            }
            $statement = $db->prepare('INSERT INTO users (name, email, password_hash, role, account_status, can_create_properties, privacy_policy_accepted_at, usage_notice_accepted_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)');
            $statement->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT), $role, $status, $canCreate]);
            $registeredId = (int)$db->lastInsertId();
            $tenantName = trim((string)($input['tenant_name'] ?? ''));
            $invitationCode = trim((string)($input['invitation_code'] ?? ''));
            if ($tenantName !== '' && $invitationCode !== '') {
                throw new DomainException('Bitte entweder einen Mandanten erstellen oder einen Einladungscode verwenden.', 422);
            }
            if ($tenantName !== '') create_tenant($db, $registeredId, $tenantName);
            if ($invitationCode !== '') consume_tenant_invitation($db, $registeredId, $invitationCode);
            $db->commit();
        } catch (PDOException $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(['error' => 'Für diese E-Mail-Adresse besteht bereits ein Konto.'], 409);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        session_regenerate_id(true);
        $registeredUser = [
            'id' => $registeredId, 'name' => $name, 'email' => $email, 'role' => $role,
            'account_status' => $status, 'can_create_properties' => (bool)$canCreate, 'avatar_key' => null,
        ];
        $_SESSION['user'] = $registeredUser;
        $_SESSION['user']['session_version'] = 0;
        respond(['user' => $registeredUser], 201);
    }

    if ($path === '/login' && $method === 'POST') {
        $input = request_data();
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $statement = $db->prepare('SELECT id, name, email, password_hash, role, account_status, can_create_properties, avatar_key, session_version FROM users WHERE email = ?');
        $statement->execute([$email]);
        $user = $statement->fetch();
        if (!$user || !password_verify((string)($input['password'] ?? ''), $user['password_hash'])) {
            respond(['error' => 'E-Mail-Adresse oder Passwort ist nicht korrekt.'], 401);
        }
        if ($user['account_status'] === 'disabled') {
            respond(['error' => 'Dieses Konto wurde durch den Administrator deaktiviert.'], 403);
        }
        session_regenerate_id(true);
        $sessionVersion = (int)$user['session_version'];
        unset($user['password_hash'], $user['session_version']);
        $user['id'] = (int)$user['id'];
        $user['can_create_properties'] = (bool)$user['can_create_properties'];
        $_SESSION['user'] = $user;
        $_SESSION['user']['session_version'] = $sessionVersion;
        respond(['user' => $user]);
    }

    if ($path === '/logout' && $method === 'POST') {
        $_SESSION = [];
        session_destroy();
        respond(['ok' => true]);
    }

    if ($path === '/password-reset' && $method === 'POST') {
        $input = request_data();
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $statement = $db->prepare('SELECT id, email FROM users WHERE email = ?');
        $statement->execute([$email]);
        $account = $statement->fetch();
        if ($account) {
            $recent = $db->prepare('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ? AND created_at >= ?');
            $recent->execute([(int)$account['id'], (new DateTimeImmutable('-15 minutes'))->format('Y-m-d H:i:s')]);
            if ((int)$recent->fetchColumn() < 3) {
                $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
                $tokenHash = hash('sha256', $token);
                $expires = (new DateTimeImmutable('+1 hour'))->format('Y-m-d H:i:s');
                $insert = $db->prepare('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)');
                $insert->execute([(int)$account['id'], $tokenHash, $expires]);
                $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
                if ($appUrl !== '') {
                    $link = $appUrl . '/?reset=' . rawurlencode($token);
                    $subject = 'Passwort zurücksetzen – Salz & Kiefer';
                    $message = "Hallo,\n\nüber diesen Link kannst du dein Passwort innerhalb einer Stunde zurücksetzen:\n{$link}\n\nFalls du die Anfrage nicht gestellt hast, kannst du diese E-Mail ignorieren.";
                    $headers = "Content-Type: text/plain; charset=UTF-8\r\n";
                    @mail((string)$account['email'], $subject, $message, $headers);
                }
            }
        }
        respond(['message' => 'Falls ein Konto mit dieser Adresse besteht, wurde eine E-Mail zum Zurücksetzen versendet.']);
    }

    if ($path === '/password-reset/confirm' && $method === 'POST') {
        $input = request_data();
        $token = (string)($input['token'] ?? '');
        $password = (string)($input['password'] ?? '');
        $passwordConfirmation = $input['password_confirmation'] ?? null;
        if (strlen($token) < 40 || strlen($token) > 60 || strlen($password) < 12 || strlen($password) > 200
            || !is_string($passwordConfirmation) || !hash_equals($password, $passwordConfirmation)) {
            respond(['error' => 'Der Link ist ungültig oder das Passwort erfüllt die Anforderungen nicht.'], 422);
        }
        $tokenHash = hash('sha256', $token);
        $db->beginTransaction();
        try {
            $statement = $db->prepare('SELECT id, user_id FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?');
            $statement->execute([$tokenHash, (new DateTimeImmutable())->format('Y-m-d H:i:s')]);
            $reset = $statement->fetch();
            if (!$reset) {
                $db->rollBack();
                respond(['error' => 'Der Link ist ungültig oder abgelaufen.'], 422);
            }
            $consume = $db->prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL');
            $consume->execute([(new DateTimeImmutable())->format('Y-m-d H:i:s'), (int)$reset['id']]);
            if ($consume->rowCount() !== 1) {
                $db->rollBack();
                respond(['error' => 'Der Link wurde bereits verwendet.'], 422);
            }
            $update = $db->prepare('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?');
            $update->execute([password_hash($password, PASSWORD_DEFAULT), (int)$reset['user_id']]);
            $invalidate = $db->prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL');
            $invalidate->execute([(new DateTimeImmutable())->format('Y-m-d H:i:s'), (int)$reset['user_id']]);
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['message' => 'Dein Passwort wurde geändert. Du kannst dich jetzt anmelden.']);
    }

    $user = require_user();
    $userId = (int)$user['id'];
    $storedSessionVersion = (int)($user['session_version'] ?? 0);
    $currentUser = $db->prepare('SELECT id, name, email, role, account_status, can_create_properties, avatar_key, session_version FROM users WHERE id = ?');
    $currentUser->execute([$userId]);
    $user = $currentUser->fetch();
    if (!$user || $user['account_status'] === 'disabled') {
        unset($_SESSION['user']);
        respond(['error' => 'Dieses Konto ist nicht verfügbar.'], 403);
    }
    if ((int)$user['session_version'] !== $storedSessionVersion) {
        unset($_SESSION['user']);
        session_regenerate_id(true);
        respond(['error' => 'Bitte melden Sie sich erneut an.'], 401);
    }
    $sessionVersion = (int)$user['session_version'];
    $user['id'] = (int)$user['id'];
    $user['can_create_properties'] = (bool)$user['can_create_properties'];
    unset($user['session_version']);
    $_SESSION['user'] = $user;
    $_SESSION['user']['session_version'] = $sessionVersion;
    if ($user['account_status'] === 'pending' && $path !== '/logout') {
        respond(['error' => 'Dein Konto wartet noch auf die Freigabe durch den Administrator.'], 403);
    }

    if ($path === '/account/avatar' && $method === 'GET') {
        $avatarKey = (string)($user['avatar_key'] ?? '');
        $requestedAvatarKey = (string)($_GET['v'] ?? '');
        if ($requestedAvatarKey !== '' && $requestedAvatarKey !== $avatarKey) {
            $tenantId = requested_tenant_id();
            if ($tenantId === null) {
                respond(['error' => 'Keine Berechtigung für dieses Profilbild.'], 403);
            }
            tenant_access($db, $user, $tenantId);
            $avatar = $db->prepare('SELECT u.avatar_key FROM users u JOIN tenant_memberships m ON m.user_id = u.id WHERE m.tenant_id = ? AND u.avatar_key = ?');
            $avatar->execute([$tenantId, $requestedAvatarKey]);
            $avatarKey = (string)($avatar->fetchColumn() ?: '');
        }
        if (preg_match('/\A([a-f0-9]{48})\.(jpg|png|webp)\z/', $avatarKey, $matches) !== 1) {
            respond(['error' => 'Kein Profilbild vorhanden.'], 404);
        }
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'avatars' . DIRECTORY_SEPARATOR . $avatarKey;
        if (!is_file($file)) {
            respond(['error' => 'Profilbild wurde nicht gefunden.'], 404);
        }
        $mime = ['jpg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp'][$matches[2]];
        header('Content-Type: ' . $mime);
        header('Content-Length: ' . filesize($file));
        header('Cache-Control: private, max-age=31536000, immutable');
        header('X-Content-Type-Options: nosniff');
        header("Content-Security-Policy: default-src 'none'; sandbox");
        header('Content-Disposition: inline; filename="profile-image.' . $matches[2] . '"');
        session_write_close();
        readfile($file);
        exit;
    }

    if ($path === '/account/avatar' && $method === 'POST') {
        if (empty($_POST) && empty($_FILES) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
            respond(['error' => 'Das Profilbild überschreitet das Serverlimit. Bitte eine kleinere Datei wählen.'], 413);
        }
        $upload = $_FILES['file'] ?? null;
        $uploadError = is_array($upload) ? ($upload['error'] ?? UPLOAD_ERR_NO_FILE) : UPLOAD_ERR_NO_FILE;
        if (in_array($uploadError, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            respond(['error' => 'Das Profilbild darf höchstens 5 MB groß sein.'], 413);
        }
        if ($uploadError !== UPLOAD_ERR_OK || !is_array($upload) || !is_uploaded_file((string)($upload['tmp_name'] ?? ''))) {
            respond(['error' => 'Bitte wähle ein Profilbild aus.'], 422);
        }
        $fileSize = filesize((string)$upload['tmp_name']);
        if ($fileSize === false || $fileSize <= 0) {
            respond(['error' => 'Die Bilddatei ist leer oder ungültig.'], 422);
        }
        if ($fileSize > 5 * 1024 * 1024) {
            respond(['error' => 'Das Profilbild darf höchstens 5 MB groß sein.'], 413);
        }
        $image = @getimagesize((string)$upload['tmp_name']);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file((string)$upload['tmp_name']);
        $extensions = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];
        if ($image === false || !isset($extensions[$mime]) || ($image['mime'] ?? '') !== $mime
            || $image[0] < 1 || $image[1] < 1 || $image[0] > 4096 || $image[1] > 4096
            || $image[0] * $image[1] > 16777216) {
            respond(['error' => 'Erlaubt sind gültige JPG-, PNG- oder WebP-Bilder bis 4096 × 4096 Pixel.'], 422);
        }

        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $directory = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'avatars';
        if (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
            respond(['error' => 'Der Profilbildspeicher ist nicht verfügbar.'], 500);
        }
        chmod($directory, 0700);
        $avatarKey = bin2hex(random_bytes(24)) . '.' . $extensions[$mime];
        $file = $directory . DIRECTORY_SEPARATOR . $avatarKey;
        try {
            if (!move_uploaded_file((string)$upload['tmp_name'], $file) || !chmod($file, 0600)) {
                throw new RuntimeException('Could not store profile image');
            }
            $update = $db->prepare('UPDATE users SET avatar_key = ? WHERE id = ?');
            $update->execute([$avatarKey, $userId]);
        } catch (Throwable $error) {
            if (is_file($file) && !unlink($file)) {
                error_log('Could not remove failed profile image upload');
            }
            error_log('Profile image upload failed: ' . $error->getMessage());
            respond(['error' => 'Das Profilbild konnte nicht gespeichert werden. Bitte den Betreiber kontaktieren.'], 500);
        }
        $oldKey = (string)($user['avatar_key'] ?? '');
        if (preg_match('/\A[a-f0-9]{48}\.(jpg|png|webp)\z/', $oldKey) === 1) {
            $oldFile = $directory . DIRECTORY_SEPARATOR . $oldKey;
            if (is_file($oldFile) && !unlink($oldFile)) {
                error_log('Could not remove replaced profile image');
            }
        }
        $_SESSION['user']['avatar_key'] = $avatarKey;
        respond(['avatar_key' => $avatarKey]);
    }

    if ($path === '/account/avatar' && $method === 'DELETE') {
        $oldKey = (string)($user['avatar_key'] ?? '');
        $update = $db->prepare('UPDATE users SET avatar_key = NULL WHERE id = ?');
        $update->execute([$userId]);
        $_SESSION['user']['avatar_key'] = null;
        if (preg_match('/\A[a-f0-9]{48}\.(jpg|png|webp)\z/', $oldKey) === 1) {
            $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
            $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'avatars' . DIRECTORY_SEPARATOR . $oldKey;
            if (is_file($file) && !unlink($file)) {
                error_log('Could not remove deleted profile image');
            }
        }
        respond(['avatar_key' => null]);
    }

    if ($path === '/account/password' && $method === 'PUT') {
        $input = request_data();
        if (!isset($input['current_password'], $input['password'], $input['password_confirmation'])
            || !is_string($input['current_password']) || !is_string($input['password'])
            || !is_string($input['password_confirmation'])) {
            respond(['error' => 'Bitte gib dein aktuelles und dein neues Passwort zweimal ein.'], 422);
        }
        $currentPassword = $input['current_password'];
        $newPassword = $input['password'];
        if (strlen($newPassword) < 12 || strlen($newPassword) > 200
            || !hash_equals($newPassword, $input['password_confirmation'])) {
            respond(['error' => 'Das neue Passwort muss mindestens 12 Zeichen lang sein und beide Eingaben müssen übereinstimmen.'], 422);
        }
        $passwordQuery = $db->prepare('SELECT password_hash FROM users WHERE id = ?');
        $passwordQuery->execute([$userId]);
        if (!password_verify($currentPassword, (string)$passwordQuery->fetchColumn())) {
            respond(['error' => 'Das aktuelle Passwort ist nicht korrekt.'], 403);
        }
        $now = (new DateTimeImmutable())->format('Y-m-d H:i:s');
        $db->beginTransaction();
        try {
            $updatePassword = $db->prepare('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?');
            $updatePassword->execute([password_hash($newPassword, PASSWORD_DEFAULT), $userId]);
            $invalidate = $db->prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL');
            $invalidate->execute([$now, $userId]);
            $versionQuery = $db->prepare('SELECT session_version FROM users WHERE id = ?');
            $versionQuery->execute([$userId]);
            $newSessionVersion = (int)$versionQuery->fetchColumn();
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        $_SESSION['user']['session_version'] = $newSessionVersion;
        session_regenerate_id(true);
        respond(['message' => 'Dein Passwort wurde geändert.']);
    }

    if ($path === '/account/google-email' && $method === 'GET') {
        respond(['email' => $user['email'], 'google_login_email' => google_login_email($db, $userId)]);
    }

    if ($path === '/account/google-email' && $method === 'PUT') {
        $input = request_data();
        if (!isset($input['google_login_email'], $input['password'])
            || !is_string($input['google_login_email']) || !is_string($input['password'])) {
            respond(['error' => 'Bitte Google-Adresse und aktuelles Dashboard-Passwort eingeben.'], 422);
        }
        try {
            $email = save_google_login_email($db, $userId, $input['google_login_email'], $input['password']);
        } catch (DomainException $error) {
            respond(['error' => $error->getMessage()], $error->getCode());
        }
        respond(['email' => $user['email'], 'google_login_email' => $email]);
    }
    require __DIR__ . '/tenant_routes.php';
    $selectedTenantId = requested_tenant_id();
    $platformRoute = str_starts_with($path, '/admin/') || $path === '/settings' || $path === '/settings/test-gemini';
    if ($selectedTenantId !== null && !$platformRoute) tenant_access($db, $user, $selectedTenantId);
    $visibleQuery = $db->prepare("SELECT p.id FROM properties p JOIN tenants t ON t.id = p.tenant_id JOIN tenant_memberships m ON m.tenant_id = t.id AND m.user_id = ? WHERE t.status = 'active'" . ($selectedTenantId === null ? '' : ' AND t.id = ?'));
    $visibleQuery->execute($selectedTenantId === null ? [$userId] : [$userId, $selectedTenantId]);
    $visiblePropertyIds = array_map('intval', $visibleQuery->fetchAll(PDO::FETCH_COLUMN));
    $visiblePropertySql = $visiblePropertyIds ? implode(',', $visiblePropertyIds) : '0';

    if ($path === '/notifications' && $method === 'GET') {
        if ($selectedTenantId === null) {
            respond(['notifications' => []]);
        }
        $notifications = $db->prepare('SELECT e.id, e.entity_type, e.entity_id, e.action, e.property_id, p.name AS property_name,
            e.created_at, u.name AS actor_name, u.avatar_key AS actor_avatar_key, r.read_at
            FROM audit_events e
            JOIN properties p ON p.id = e.property_id
            JOIN users u ON u.id = e.actor_user_id
            LEFT JOIN audit_event_reads r ON r.event_id = e.id AND r.user_id = ?
            WHERE e.tenant_id = ? AND e.actor_user_id <> ? AND r.deleted_at IS NULL
            ORDER BY e.created_at DESC, e.id DESC LIMIT 40');
        $notifications->execute([$userId, $selectedTenantId, $userId]);
        respond(['notifications' => $notifications->fetchAll()]);
    }

    if (($path === '/notifications/read-all' && $method === 'POST') || ($path === '/notifications' && $method === 'DELETE')) {
        if ($selectedTenantId === null) {
            respond(['error' => 'Mandant nicht ausgewählt.'], 400);
        }
        $sqlite = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
        if ($method === 'POST') {
            $sql = ($sqlite ? 'INSERT OR IGNORE' : 'INSERT IGNORE')
                . ' INTO audit_event_reads (event_id, user_id) SELECT id, ? FROM audit_events WHERE tenant_id = ? AND actor_user_id <> ?';
        } else {
            $sql = 'INSERT INTO audit_event_reads (event_id, user_id, deleted_at) SELECT id, ?, CURRENT_TIMESTAMP FROM audit_events WHERE tenant_id = ? AND actor_user_id <> ?'
                . ($sqlite ? ' ON CONFLICT(event_id, user_id) DO UPDATE SET deleted_at = CURRENT_TIMESTAMP' : ' ON DUPLICATE KEY UPDATE deleted_at = CURRENT_TIMESTAMP');
        }
        $db->prepare($sql)->execute([$userId, $selectedTenantId, $userId]);
        respond(['ok' => true]);
    }

    if (preg_match('#^/notifications/(\d+)/read$#', $path, $notificationMatches) === 1 && in_array($method, ['POST', 'DELETE'], true)) {
        if ($selectedTenantId === null) {
            respond(['error' => 'Mandant nicht ausgewählt.'], 400);
        }
        $eventId = (int)$notificationMatches[1];
        $event = $db->prepare('SELECT e.id FROM audit_events e LEFT JOIN audit_event_reads r ON r.event_id = e.id AND r.user_id = ? WHERE e.id = ? AND e.tenant_id = ? AND e.actor_user_id <> ? AND r.deleted_at IS NULL');
        $event->execute([$userId, $eventId, $selectedTenantId, $userId]);
        if (!$event->fetchColumn()) {
            respond(['error' => 'Benachrichtigung nicht gefunden.'], 404);
        }
        if ($method === 'DELETE') {
            $unread = $db->prepare('DELETE FROM audit_event_reads WHERE event_id = ? AND user_id = ? AND deleted_at IS NULL');
            $unread->execute([$eventId, $userId]);
            respond(['ok' => true]);
        }
        if ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            $read = $db->prepare('INSERT INTO audit_event_reads (event_id, user_id) VALUES (?, ?) ON CONFLICT(event_id, user_id) DO UPDATE SET read_at = CURRENT_TIMESTAMP');
        } else {
            $read = $db->prepare('INSERT INTO audit_event_reads (event_id, user_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE read_at = CURRENT_TIMESTAMP');
        }
        $read->execute([$eventId, $userId]);
        respond(['ok' => true]);
    }

    if ($path === '/settings' && $method === 'GET') {
        require_admin($user);
        $apiKey = getenv('GEMINI_API_KEY') ?: '';
        $result = $apiKey === '' ? ['error' => 'GEMINI_API_KEY ist auf dem Server nicht gesetzt.'] : list_gemini_models($apiKey);
        respond([
            'gemini_model' => configured_gemini_model($db),
            'gemini_configured' => $apiKey !== '',
            'models' => $result['models'] ?? [],
            'models_error' => $result['error'] ?? null,
            'registration_enabled' => registration_enabled($db),
        ]);
    }

    if ($path === '/settings' && $method === 'PUT') {
        require_admin($user);
        $input = request_data();
        $model = isset($input['gemini_model']) ? trim((string)$input['gemini_model']) : null;
        $registrationEnabled = $input['registration_enabled'] ?? null;
        if (($model === null && !is_bool($registrationEnabled))
            || ($model !== null && preg_match('/^[a-z0-9][a-z0-9.\\-]{0,79}$/i', $model) !== 1)
            || ($registrationEnabled !== null && !is_bool($registrationEnabled))) {
            respond(['error' => 'Bitte die Einstellungen prüfen.'], 422);
        }
        $db->beginTransaction();
        try {
            if ($registrationEnabled !== null) {
                $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            }
            foreach (['gemini_model' => $model, 'registration_enabled' => $registrationEnabled === null ? null : ($registrationEnabled ? '1' : '0')] as $key => $value) {
                if ($value === null) continue;
                $update = $db->prepare('UPDATE app_settings SET setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE setting_key = ?');
                $update->execute([$value, $key]);
                if ($update->rowCount() === 0) {
                    $exists = $db->prepare('SELECT 1 FROM app_settings WHERE setting_key = ?');
                    $exists->execute([$key]);
                    if ($exists->fetchColumn() === false) {
                        $db->prepare('INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)')->execute([$key, $value]);
                    }
                }
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        respond([
            'gemini_model' => $model ?? configured_gemini_model($db),
            'registration_enabled' => registration_enabled($db),
        ]);
    }

    if ($path === '/settings/test-gemini' && $method === 'POST') {
        require_admin($user);
        $apiKey = getenv('GEMINI_API_KEY') ?: '';
        $model = trim((string)(request_data()['gemini_model'] ?? ''));
        if ($apiKey === '' || preg_match('/^[a-z0-9][a-z0-9.\\-]{0,79}$/i', $model) !== 1) {
            respond(['error' => 'API-Key oder Modell fehlt.'], 422);
        }
        respond(test_gemini_model($apiKey, $model));
    }

    if ($path === '/admin/users' && $method === 'GET') {
        require_admin($user);
        $users = $db->query('SELECT id, name, email, role, account_status, created_at FROM users ORDER BY created_at');
        $userRows = $users->fetchAll();
        foreach ($userRows as &$row) {
            $row['id'] = (int)$row['id'];
        }
        respond(['users' => $userRows]);
    }

    if (preg_match('#^/admin/users/(\d+)$#', $path, $matches) === 1 && $method === 'PUT') {
        require_admin($user);
        $targetId = (int)$matches[1];
        $input = request_data();
        $status = $input['account_status'] ?? '';
        $role = $input['role'] ?? '';
        if ($targetId === $userId || !in_array($status, ['active', 'pending', 'disabled'], true) || !in_array($role, ['admin', 'user'], true)) {
            respond(['error' => 'Bitte Kontostatus und Plattformrolle prüfen. Das eigene Konto kann hier nicht geändert werden.'], 422);
        }
        $db->beginTransaction();
        try {
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            $actor = $db->prepare("SELECT role FROM users WHERE id = ? AND account_status = 'active'");
            $actor->execute([$userId]);
            if ($actor->fetchColumn() !== 'admin') throw new DomainException('Die Administratorberechtigung ist nicht mehr verfügbar.', 403);
            $target = $db->prepare('SELECT id FROM users WHERE id = ?');
            $target->execute([$targetId]);
            if (!$target->fetchColumn()) throw new DomainException('Benutzer nicht gefunden.', 404);
            if ($status !== 'active') {
                $owners = $db->prepare("SELECT m.tenant_id FROM tenant_memberships m WHERE m.user_id = ? AND m.role = 'owner' AND NOT EXISTS (SELECT 1 FROM tenant_memberships other JOIN users u ON u.id = other.user_id WHERE other.tenant_id = m.tenant_id AND other.user_id <> m.user_id AND other.role = 'owner' AND u.account_status = 'active')");
                $owners->execute([$targetId]);
                if ($owners->fetchColumn()) throw new DomainException('Bitte zuerst einen weiteren aktiven Owner für die Mandanten dieses Nutzers benennen.', 409);
            }
            $db->prepare('UPDATE users SET account_status = ?, role = ? WHERE id = ?')->execute([$status, $role, $targetId]);
            if ((int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'admin' AND account_status = 'active'")->fetchColumn() === 0) {
                throw new DomainException('Mindestens ein aktiver Plattformadministrator muss erhalten bleiben.', 409);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        respond(['ok' => true]);
    }

    require __DIR__ . '/travel_routes.php';

    if ($path === '/properties' && $method === 'GET') {
        $statement = $db->query("SELECT p.id, p.tenant_id, p.name, p.address, p.purchase_price, p.building_price, p.purchase_date, p.living_area, p.description, p.active, p.inventory_price, p.building_share, p.land_share, p.depreciation_rate, CASE WHEN m.role IN ('owner', 'user') THEN 1 ELSE 0 END AS can_edit FROM properties p JOIN tenant_memberships m ON m.tenant_id = p.tenant_id AND m.user_id = {$userId} WHERE p.id IN ({$visiblePropertySql}) ORDER BY p.created_at");
        $properties = $statement->fetchAll();
        foreach ($properties as &$property) {
            $property['can_edit'] = (bool)$property['can_edit'];
            $property['active'] = (bool)$property['active'];
        }
        respond(['properties' => $properties]);
    }

    if (($path === '/properties' && $method === 'POST')
        || (preg_match('#^/properties/(\d+)$#', $path, $propertyMatches) === 1 && $method === 'PUT')) {
        $updating = $method === 'PUT';
        $propertyId = $updating ? (int)$propertyMatches[1] : 0;
        if ($updating) {
            require_property_access($db, $user, $propertyId, 'edit');
        } else {
            if ($selectedTenantId === null) respond(['error' => 'Bitte zuerst einen Mandanten wählen.'], 422);
            tenant_access($db, $user, $selectedTenantId, 'owner');
        }
        $input = request_data();
        $name = trim((string)($input['name'] ?? ''));
        $address = trim((string)($input['address'] ?? ''));
        $price = filter_var($input['purchase_price'] ?? 0, FILTER_VALIDATE_FLOAT);
        $purchaseDate = $input['purchase_date'] ?? null;
        $inventoryPrice = filter_var($input['inventory_price'] ?? 0, FILTER_VALIDATE_FLOAT);
        $area = ($input['living_area'] ?? '') === '' ? null : filter_var($input['living_area'], FILTER_VALIDATE_FLOAT);
        $buildingShare = filter_var($input['building_share'] ?? 80, FILTER_VALIDATE_FLOAT);
        $buildingPrice = isset($input['building_price'])
            ? filter_var($input['building_price'], FILTER_VALIDATE_FLOAT)
            : ($price === false || $buildingShare === false ? false : round($price * $buildingShare / 100, 2));
        $depreciationRate = filter_var($input['depreciation_rate'] ?? 2, FILTER_VALIDATE_FLOAT);
        $landShare = $buildingShare === false ? 0 : round(100 - $buildingShare, 2);
        if ($name === '' || mb_strlen($name) > 160 || mb_strlen($address) > 255 || $price === false || $price < 0
            || $inventoryPrice === false || $inventoryPrice < 0 || ($area !== null && ($area === false || $area <= 0))
            || $buildingShare === false || $buildingShare < 0 || $buildingShare > 100
            || $buildingPrice === false || $buildingPrice < 0 || ($price !== false && $buildingPrice > $price)
            || $depreciationRate === false || $depreciationRate <= 0 || $depreciationRate > 100
            || ($purchaseDate !== null && $purchaseDate !== '' && !valid_date($purchaseDate))) {
            respond(['error' => 'Bitte prüfen Sie Name, Adresse, Kaufpreis und Kaufdatum.'], 422);
        }
        if (isset($input['building_price']) && $price > 0) {
            $buildingShare = round($buildingPrice / $price * 100, 2);
            $landShare = round(100 - $buildingShare, 2);
        }
        if ($updating) {
            $statement = $db->prepare('UPDATE properties SET name = ?, address = ?, purchase_price = ?, building_price = ?, purchase_date = ?, living_area = ?, inventory_price = ?, building_share = ?, land_share = ?, depreciation_rate = ? WHERE id = ?');
            $statement->execute([$name, $address, $price, $buildingPrice, $purchaseDate ?: null, $area, $inventoryPrice, $buildingShare, $landShare, $depreciationRate, $propertyId]);
            respond(['id' => $propertyId]);
        }
        $statement = $db->prepare('INSERT INTO properties (user_id, tenant_id, name, address, purchase_price, building_price, purchase_date, living_area, inventory_price, building_share, land_share, depreciation_rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $statement->execute([$userId, $selectedTenantId, $name, $address, $price, $buildingPrice, $purchaseDate ?: null, $area, $inventoryPrice, $buildingShare, $landShare, $depreciationRate]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if ($path === '/transactions' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        $transactionId = filter_input(INPUT_GET, 'transaction_id', FILTER_VALIDATE_INT);
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT t.id, t.property_id, p.name AS property_name, t.kind, t.category, t.label, t.amount, t.transaction_date, t.description,
            u.name AS created_by_name, u.avatar_key AS created_by_avatar_key,
            d.id AS document_id, d.original_name AS document_name
            FROM transactions t JOIN properties p ON p.id = t.property_id JOIN users u ON u.id = t.user_id
            LEFT JOIN document_transactions dt ON dt.transaction_id = t.id
            LEFT JOIN documents d ON d.id = dt.document_id AND d.property_id = t.property_id
            WHERE t.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND t.property_id = ?';
            $params[] = $propertyId;
        }
        $label = trim((string)($_GET['label'] ?? ''));
        if ($label !== '') {
            $query .= ' AND EXISTS (SELECT 1 FROM transaction_labels tl WHERE tl.transaction_id = t.id AND tl.label = ?)';
            $params[] = $label;
        }
        if ($transactionId !== false && $transactionId !== null && $transactionId > 0) {
            $query .= ' AND t.id = ?';
            $params[] = $transactionId;
        }
        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        $month = filter_input(INPUT_GET, 'month', FILTER_VALIDATE_INT);
        if ($year !== false && $year !== null && $year >= 2000 && $year <= 2100
            && $month !== false && $month !== null && $month >= 1 && $month <= 12) {
            $periodStart = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
            $query .= ' AND t.transaction_date >= ? AND t.transaction_date < ?';
            $params[] = $periodStart->format('Y-m-d');
            $params[] = $periodStart->modify('+1 month')->format('Y-m-d');
        }
        $limit = ($_GET['export'] ?? '') === '1' ? 10000 : 100;
        $query .= ' ORDER BY t.transaction_date DESC, t.id DESC LIMIT ' . $limit;
        $statement = $db->prepare($query);
        $statement->execute($params);
        $transactions = $statement->fetchAll();
        $labelsByTransaction = [];
        if ($transactions !== []) {
            $ids = array_values(array_unique(array_column($transactions, 'id')));
            $placeholders = implode(',', array_fill(0, count($ids), '?'));
            $transactionLabels = $db->prepare("SELECT transaction_id, label FROM transaction_labels WHERE transaction_id IN ({$placeholders}) ORDER BY position, label");
            $transactionLabels->execute($ids);
            foreach ($transactionLabels->fetchAll() as $row) {
                $labelsByTransaction[$row['transaction_id']][] = $row['label'];
            }
        }
        foreach ($transactions as &$transaction) {
            $transaction['labels'] = $labelsByTransaction[$transaction['id']] ?? [];
        }
        unset($transaction);
        $yearExpression = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
            ? "CAST(strftime('%Y', t.transaction_date) AS INTEGER)"
            : 'YEAR(t.transaction_date)';
        $labelQuery = "SELECT tl.label, {$yearExpression} AS year, SUM(t.amount) AS total,
            SUM(CASE WHEN t.kind = 'income' THEN t.amount ELSE 0 END) AS income,
            SUM(CASE WHEN t.kind = 'expense' THEN t.amount ELSE 0 END) AS expense
            FROM transactions t JOIN transaction_labels tl ON tl.transaction_id = t.id WHERE t.property_id IN ({$visiblePropertySql})";
        $labelParams = [];
        if ($propertyId !== null) {
            $labelQuery .= ' AND t.property_id = ?';
            $labelParams[] = $propertyId;
        }
        $labelQuery .= ' GROUP BY tl.label, year ORDER BY tl.label, year';
        $labelStatement = $db->prepare($labelQuery);
        $labelStatement->execute($labelParams);
        $availableLabels = $db->query("SELECT DISTINCT tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id WHERE t.property_id IN ({$visiblePropertySql}) ORDER BY tl.label")->fetchAll(PDO::FETCH_COLUMN);
        respond(['transactions' => $transactions, 'label_totals' => $labelStatement->fetchAll(), 'available_labels' => $availableLabels]);
    }

    if ($path === '/recurring-expenses' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT r.id, r.property_id, p.name AS property_name, r.category, r.amount, r.description, r.interval_months, r.interval_type, r.weekday, r.start_date, r.end_date FROM recurring_expenses r JOIN properties p ON p.id = r.property_id WHERE r.active = 1 AND r.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND r.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY p.name, r.category';
        $statement = $db->prepare($query);
        $statement->execute($params);
        respond(['recurring_expenses' => $statement->fetchAll()]);
    }

    $updatingRecurringExpense = preg_match('#^/recurring-expenses/(\\d+)$#', $path, $recurringMatches) === 1 && $method === 'PUT';
    if (($path === '/recurring-expenses' && $method === 'POST') || $updatingRecurringExpense) {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $category = trim((string)($input['category'] ?? ''));
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $description = trim((string)($input['description'] ?? ''));
        $intervalType = $input['interval_type'] ?? 'monthly';
        $weekly = $intervalType === 'weekly';
        $interval = $weekly ? 1 : filter_var($input['interval_months'] ?? null, FILTER_VALIDATE_INT);
        $weekday = $weekly ? filter_var($input['weekday'] ?? null, FILTER_VALIDATE_INT) : null;
        $startDate = $input['start_date'] ?? '';
        $endDate = $input['end_date'] ?? null;
        if (!$propertyId || $category === '' || mb_strlen($category) > 80 || $amount === false || $amount <= 0
            || mb_strlen($description) > 500 || !in_array($intervalType, ['monthly', 'weekly'], true)
            || $interval === false || $interval < 1 || $interval > 65535
            || ($weekly && ($weekday === false || $weekday < 1 || $weekday > 7))
            || !valid_date($startDate) || ($endDate !== null && $endDate !== '' && (!valid_date($endDate) || $endDate < $startDate))) {
            respond(['error' => 'Bitte prüfen Sie Kategorie, Betrag, Intervall und Zeitraum der regelmäßigen Ausgabe.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ($updatingRecurringExpense) {
            $recurringId = (int)$recurringMatches[1];
            $lookup = $db->prepare('SELECT property_id FROM recurring_expenses WHERE id = ? AND active = 1');
            $lookup->execute([$recurringId]);
            $existingPropertyId = $lookup->fetchColumn();
            if ($existingPropertyId === false) {
                respond(['error' => 'Regelmäßige Ausgabe nicht gefunden.'], 404);
            }
            require_property_access($db, $user, (int)$existingPropertyId, 'edit');
            $update = $db->prepare('UPDATE recurring_expenses SET property_id = ?, category = ?, amount = ?, description = ?, interval_months = ?, interval_type = ?, weekday = ?, start_date = ?, end_date = ? WHERE id = ? AND active = 1');
            $update->execute([$propertyId, $category, $amount, $description, $interval, $intervalType, $weekday, $startDate, $endDate ?: null, $recurringId]);
            respond(['ok' => true]);
        }
        $insert = $db->prepare('INSERT INTO recurring_expenses (user_id, property_id, category, amount, description, interval_months, interval_type, weekday, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $insert->execute([$userId, $propertyId, $category, $amount, $description, $interval, $intervalType, $weekday, $startDate, $endDate ?: null]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/recurring-expenses/(\\d+)$#', $path, $recurringMatches) === 1 && $method === 'DELETE') {
        $recurringId = (int)$recurringMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM recurring_expenses WHERE id = ? AND active = 1');
        $lookup->execute([$recurringId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Regelmäßige Ausgabe nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $delete = $db->prepare('UPDATE recurring_expenses SET active = 0 WHERE id = ?');
        $delete->execute([$recurringId]);
        respond(['ok' => true]);
    }

    if ($path === '/transactions' && $method === 'POST') {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $kind = $input['kind'] ?? '';
        $category = trim((string)($input['category'] ?? ''));
        $labels = transaction_input_labels($input) ?? [];
        $label = $labels[0] ?? '';
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['transaction_date'] ?? '';
        $description = trim((string)($input['description'] ?? ''));
        if (!$propertyId || !in_array($kind, ['income', 'expense'], true) || $category === '' || mb_strlen($category) > 80 || mb_strlen($label) > 100
            || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 500) {
            respond(['error' => 'Bitte prüfen Sie Datum, Betrag, Kategorie und Label.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $documentId = null;
        if (array_key_exists('document_id', $input)) {
            $documentId = filter_var($input['document_id'], FILTER_VALIDATE_INT);
            if (!$documentId || $documentId < 1) {
                respond(['error' => 'Ungültiges Dokument.'], 422);
            }
        }
        $db->beginTransaction();
        try {
            if ($documentId !== null) {
                $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
                $documentQuery = $db->prepare('SELECT id FROM documents WHERE id = ? AND property_id = ?' . $lock);
                $documentQuery->execute([$documentId, $propertyId]);
                if (!$documentQuery->fetchColumn()) {
                    $db->rollBack();
                    respond(['error' => 'Dokument nicht gefunden oder einer anderen Ferienwohnung zugeordnet.'], 404);
                }
                $existing = $db->prepare('SELECT transaction_id FROM document_transactions WHERE document_id = ?');
                $existing->execute([$documentId]);
                if ($transactionId = $existing->fetchColumn()) {
                    $db->commit();
                    respond(['id' => (int)$transactionId, 'duplicate' => true]);
                }
            }
            $statement = $db->prepare('INSERT INTO transactions (user_id, property_id, kind, category, label, amount, transaction_date, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            $statement->execute([$userId, $propertyId, $kind, $category, $label, $amount, $date, $description]);
            $transactionId = (int)$db->lastInsertId();
            replace_transaction_labels($db, $transactionId, $labels);
            if ($documentId !== null) {
                $link = $db->prepare('INSERT INTO document_transactions (document_id, transaction_id) VALUES (?, ?)');
                $link->execute([$documentId, $transactionId]);
            }
            record_audit_event($db, $userId, (int)$propertyId, 'transaction', $transactionId, 'created');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['id' => $transactionId], 201);
    }

    $updatingTransaction = preg_match('#^/transactions/(\d+)$#', $path, $transactionMatches) === 1 && $method === 'PUT';
    if ($updatingTransaction) {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $kind = $input['kind'] ?? '';
        $category = trim((string)($input['category'] ?? ''));
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['transaction_date'] ?? '';
        $description = trim((string)($input['description'] ?? ''));
        if (!$propertyId || !in_array($kind, ['income', 'expense'], true) || $category === '' || mb_strlen($category) > 80
            || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 500) {
            respond(['error' => 'Bitte prüfen Sie Datum, Betrag, Kategorie und Label.'], 422);
        }
        $transactionId = (int)$transactionMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM transactions WHERE id = ?');
        $lookup->execute([$transactionId]);
        $existingPropertyId = $lookup->fetchColumn();
        if ($existingPropertyId === false) {
            respond(['error' => 'Eintrag nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$existingPropertyId, 'edit');
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $existingLabelsQuery = $db->prepare('SELECT label FROM transaction_labels WHERE transaction_id = ?');
        $existingLabelsQuery->execute([$transactionId]);
        $existingLabels = $existingLabelsQuery->fetchAll(PDO::FETCH_COLUMN);
        $labels = transaction_input_labels($input, $existingLabels);
        $label = $labels === null ? null : ($labels[0] ?? '');
        if ((int)$existingPropertyId !== (int)$propertyId) {
            $documentLink = $db->prepare('SELECT 1 FROM document_transactions WHERE transaction_id = ?');
            $documentLink->execute([$transactionId]);
            if ($documentLink->fetchColumn()) {
                respond(['error' => 'Ein Eintrag mit verknüpftem Dokument kann nicht einer anderen Ferienwohnung zugeordnet werden.'], 409);
            }
        }
        $db->beginTransaction();
        try {
            $update = $db->prepare('UPDATE transactions SET property_id = ?, kind = ?, category = ?, label = COALESCE(?, label), amount = ?, transaction_date = ?, description = ? WHERE id = ?');
            $update->execute([$propertyId, $kind, $category, $label, $amount, $date, $description, $transactionId]);
            if ($labels !== null) {
                replace_transaction_labels($db, $transactionId, $labels);
            }
            record_audit_event($db, $userId, (int)$propertyId, 'transaction', $transactionId, 'updated');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        respond(['ok' => true]);
    }

    if (preg_match('#^/transactions/(\d+)$#', $path, $transactionMatches) === 1 && $method === 'DELETE') {
        $transactionId = (int)$transactionMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM transactions WHERE id = ?');
        $lookup->execute([$transactionId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Eintrag nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $db->beginTransaction();
        try {
            $delete = $db->prepare('DELETE FROM transactions WHERE id = ?');
            $delete->execute([$transactionId]);
            record_audit_event($db, $userId, (int)$propertyId, 'transaction', $transactionId, 'deleted');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        respond(['ok' => true]);
    }

    if ($path === '/loans' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT l.id, l.property_id, p.name AS property_name, l.bank, l.principal, l.interest_rate, l.repayment_rate, l.term_months, l.monthly_payment, l.start_date, l.closed_on, l.close_reason FROM loans l JOIN properties p ON p.id = l.property_id WHERE l.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND l.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY l.start_date DESC';
        $statement = $db->prepare($query);
        $statement->execute($params);
        $loans = $statement->fetchAll();
        $extra = $db->prepare('SELECT id, payment_date, amount FROM loan_extra_payments WHERE loan_id = ? ORDER BY payment_date');
        foreach ($loans as &$loan) {
            $extra->execute([(int)$loan['id']]);
            $loan['extra_payments'] = $extra->fetchAll();
            $loan = build_loan_schedule($loan);
        }
        unset($loan);
        respond(['loans' => $loans]);
    }

    if ($path === '/loans' && $method === 'POST') {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $errors = [];
        $values = loan_input_values($input, $errors);
        if (!$propertyId) {
            $errors['property_id'] = 'Bitte eine Ferienwohnung auswählen.';
        }
        if ($errors !== []) {
            respond(['error' => 'Bitte prüfen Sie die markierten Kreditangaben.', 'fields' => $errors], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $insert = $db->prepare('INSERT INTO loans (user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $insert->execute([$userId, $propertyId, ...array_values($values)]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/loans/(\d+)$#', $path, $loanMatches) === 1 && $method === 'PUT') {
        $loanId = (int)$loanMatches[1];
        $lookup = $db->prepare('SELECT property_id, closed_on FROM loans WHERE id = ?');
        $lookup->execute([$loanId]);
        $loan = $lookup->fetch();
        if ($loan === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$loan['property_id'], 'edit');
        if ($loan['closed_on'] !== null) {
            respond(['error' => 'Ein beendeter Kredit kann nicht bearbeitet werden.'], 409);
        }
        $errors = [];
        $values = loan_input_values(request_data(), $errors);
        if ($errors !== []) {
            respond(['error' => 'Bitte prüfen Sie die markierten Kreditangaben.', 'fields' => $errors], 422);
        }
        $update = $db->prepare('UPDATE loans SET bank = ?, principal = ?, interest_rate = ?, repayment_rate = ?, term_months = ?, monthly_payment = ?, start_date = ? WHERE id = ?');
        $update->execute([...array_values($values), $loanId]);
        respond(['ok' => true]);
    }

    if (preg_match('#^/loans/(\d+)/close$#', $path, $loanMatches) === 1 && $method === 'POST') {
        $loanId = (int)$loanMatches[1];
        $lookup = $db->prepare('SELECT property_id, start_date, closed_on FROM loans WHERE id = ?');
        $lookup->execute([$loanId]);
        $loan = $lookup->fetch();
        if ($loan === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$loan['property_id'], 'edit');
        if ($loan['closed_on'] !== null) {
            respond(['error' => 'Der Kredit wurde bereits beendet.'], 409);
        }
        $input = request_data();
        $date = $input['closed_on'] ?? '';
        $reason = $input['close_reason'] ?? '';
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        if (!valid_date($date) || ($loan['start_date'] !== null && $date < $loan['start_date']) || !in_array($reason, ['special_cancellation', 'refinancing'], true)
            || $amount === false || $amount <= 0) {
            respond(['error' => 'Bitte prüfen Sie Beendigungsdatum, Ablösebetrag und Beendigungsgrund.'], 422);
        }
        $db->beginTransaction();
        try {
            $payment = $db->prepare('INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (?, ?, ?, ?)');
            $payment->execute([$userId, $loanId, $date, $amount]);
            $close = $db->prepare('UPDATE loans SET closed_on = ?, close_reason = ? WHERE id = ? AND closed_on IS NULL');
            $close->execute([$date, $reason, $loanId]);
            if ($close->rowCount() !== 1) {
                $db->rollBack();
                respond(['error' => 'Der Kredit wurde bereits beendet.'], 409);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['ok' => true]);
    }

    if (preg_match('#^/loans/(\d+)$#', $path, $loanMatches) === 1 && $method === 'DELETE') {
        $loanId = (int)$loanMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM loans WHERE id = ?');
        $lookup->execute([$loanId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $delete = $db->prepare('DELETE FROM loans WHERE id = ?');
        $delete->execute([$loanId]);
        respond(['ok' => true]);
    }

    if (preg_match('#^/loans/(\d+)/extra-payments$#', $path, $matches) === 1 && $method === 'POST') {
        $loanId = (int)$matches[1];
        $input = request_data();
        $date = $input['payment_date'] ?? '';
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        if (!valid_date($date) || $amount === false || $amount <= 0) {
            respond(['error' => 'Bitte prüfen Sie Datum und Sondertilgungsbetrag.'], 422);
        }
        $loan = $db->prepare('SELECT property_id, closed_on FROM loans WHERE id = ?');
        $loan->execute([$loanId]);
        $loanRow = $loan->fetch();
        if ($loanRow === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$loanRow['property_id'], 'edit');
        if ($loanRow['closed_on'] !== null) {
            respond(['error' => 'Für einen beendeten Kredit können keine Sondertilgungen erfasst werden.'], 409);
        }
        $insert = $db->prepare('INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (?, ?, ?, ?)');
        $insert->execute([$userId, $loanId, $date, $amount]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/loans/(\d+)/extra-payments/(\d+)$#', $path, $matches) === 1 && in_array($method, ['PUT', 'DELETE'], true)) {
        $loanId = (int)$matches[1];
        $paymentId = (int)$matches[2];
        if ($method === 'PUT') {
            $input = request_data();
            $date = $input['payment_date'] ?? '';
            $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
            if (!valid_date($date) || $amount === false || $amount <= 0) {
                respond(['error' => 'Bitte prüfen Sie Datum und Sondertilgungsbetrag.'], 422);
            }
        }
        $lookup = $db->prepare('SELECT l.property_id FROM loans l JOIN loan_extra_payments p ON p.loan_id = l.id WHERE l.id = ? AND p.id = ?');
        $lookup->execute([$loanId, $paymentId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Sondertilgung nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ($method === 'PUT') {
            $update = $db->prepare('UPDATE loan_extra_payments SET payment_date = ?, amount = ? WHERE id = ? AND loan_id = ?');
            $update->execute([$date, $amount, $paymentId, $loanId]);
        } else {
            $delete = $db->prepare('DELETE FROM loan_extra_payments WHERE id = ? AND loan_id = ?');
            $delete->execute([$paymentId, $loanId]);
        }
        respond(['ok' => true]);
    }

    if ($path === '/bookings' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT b.id, b.property_id, p.name AS property_name, b.booking_number, b.guest_name, b.platform, b.arrival, b.departure, b.amount, b.fees, b.payout FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND b.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY b.arrival DESC LIMIT 1000';
        $statement = $db->prepare($query);
        $statement->execute($params);
        respond(['bookings' => $statement->fetchAll()]);
    }

    if (preg_match('#^/bookings/(\d+)$#', $path, $bookingMatches) === 1 && $method === 'DELETE') {
        $bookingId = (int)$bookingMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM bookings WHERE id = ?');
        $lookup->execute([$bookingId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Buchung nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $delete = $db->prepare('DELETE FROM bookings WHERE id = ?');
        $delete->execute([$bookingId]);
        respond(['ok' => true]);
    }

    if ($path === '/bookings/import' && $method === 'POST') {
        $input = request_data();
        $rows = $input['bookings'] ?? null;
        if (!is_array($rows) || count($rows) < 1 || count($rows) > 500) {
            respond(['error' => 'Der Import muss zwischen 1 und 500 Buchungen enthalten.'], 422);
        }
        $db->beginTransaction();
        $inserted = 0;
        $duplicates = 0;
        try {
            foreach ($rows as $booking) {
                if (!is_array($booking)) {
                    throw new InvalidArgumentException('Ungültige Buchungszeile.');
                }
                $propertyId = filter_var($booking['property_id'] ?? null, FILTER_VALIDATE_INT);
                $number = trim((string)($booking['booking_number'] ?? ''));
                $arrival = $booking['arrival'] ?? '';
                $departure = $booking['departure'] ?? '';
                $platform = trim((string)($booking['platform'] ?? ''));
                $guest = trim((string)($booking['guest_name'] ?? ''));
                $amount = filter_var($booking['amount'] ?? 0, FILTER_VALIDATE_FLOAT);
                $fees = filter_var($booking['fees'] ?? 0, FILTER_VALIDATE_FLOAT);
                $payout = filter_var($booking['payout'] ?? 0, FILTER_VALIDATE_FLOAT);
                if (!$propertyId || $number === '' || mb_strlen($number) > 160 || !valid_date($arrival) || !valid_date($departure)
                    || $departure <= $arrival || mb_strlen($platform) > 80 || mb_strlen($guest) > 160
                    || $amount === false || $amount < 0 || $fees === false || $fees < 0 || $payout === false || $payout < 0) {
                    throw new InvalidArgumentException('Eine Buchungszeile enthält ungültige Werte.');
                }
                $lock = $db->prepare('SELECT id FROM properties WHERE id = ?' . (getenv('DB_DRIVER') === 'sqlite' ? '' : ' FOR UPDATE'));
                $lock->execute([$propertyId]);
                if (!$lock->fetchColumn()) {
                    throw new InvalidArgumentException('Ferienwohnung nicht gefunden.');
                }
                require_property_access($db, $user, (int)$propertyId, 'edit');
                $exists = $db->prepare('SELECT id FROM bookings WHERE property_id = ? AND booking_number = ?');
                $exists->execute([$propertyId, $number]);
                if ($exists->fetchColumn()) {
                    $duplicates++;
                    continue;
                }
                $block = $db->prepare('SELECT id FROM calendar_blocks WHERE property_id = ? AND start_date < ? AND end_date > ? LIMIT 1');
                $block->execute([$propertyId, $departure, $arrival]);
                if ($block->fetchColumn()) {
                    throw new InvalidArgumentException('Eine Buchung im Import überschneidet sich mit einer Kalendersperrung.');
                }
                $insert = $db->prepare('INSERT INTO bookings (user_id, property_id, booking_number, guest_name, platform, arrival, departure, amount, fees, payout) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
                $insert->execute([$userId, $propertyId, $number, $guest, $platform, $arrival, $departure, $amount, $fees, $payout]);
                $inserted++;
            }
            $db->commit();
        } catch (Throwable $error) {
            $db->rollBack();
            if ($error instanceof InvalidArgumentException) {
                respond(['error' => $error->getMessage()], 422);
            }
            throw $error;
        }
        respond(['inserted' => $inserted, 'duplicates' => $duplicates]);
    }

    if ($path === '/calendar' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT);
        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        $month = filter_input(INPUT_GET, 'month', FILTER_VALIDATE_INT);
        if (!$propertyId || !$year || !$month || $year < 2000 || $year > 2100 || $month < 1 || $month > 12) {
            respond(['error' => 'Bitte wählen Sie Ferienwohnung, Monat und Jahr.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId);
        $first = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
        $next = $first->modify('+1 month');
        $statement = $db->prepare('SELECT id, booking_number, guest_name, platform, arrival, departure, amount, payout FROM bookings WHERE property_id = ? AND arrival < ? AND departure > ? ORDER BY arrival');
        $statement->execute([$propertyId, $next->format('Y-m-d'), $first->format('Y-m-d')]);
        $bookings = $statement->fetchAll();
        $blocksQuery = $db->prepare('SELECT id, start_date, end_date, description, usage_type FROM calendar_blocks WHERE property_id = ? AND start_date < ? AND end_date > ? ORDER BY start_date');
        $blocksQuery->execute([$propertyId, $next->format('Y-m-d'), $first->format('Y-m-d')]);
        $blocks = $blocksQuery->fetchAll();
        $occupancy = tax_occupancy($db, (string)$propertyId, (int)$year)['monthly'][$month - 1];
        $nights = $occupancy['rented_days'];
        respond([
            'bookings' => $bookings,
            'blocks' => $blocks,
            'occupied_nights' => $nights,
            'days_in_month' => (int)$first->format('t'),
            'occupancy_rate' => round($nights / (int)$first->format('t') * 100, 1),
            'usage_days' => $occupancy,
        ]);
    }

    if (preg_match('#^/calendar/blocks/(\d+)$#', $path, $blockMatches) && in_array($method, ['PUT', 'DELETE'], true)) {
        $lookup = $db->prepare('SELECT property_id FROM calendar_blocks WHERE id = ?');
        $lookup->execute([$blockMatches[1]]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) respond(['error' => 'Sperrung nicht gefunden.'], 404);
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ($method === 'DELETE') {
            $save = $db->prepare('DELETE FROM calendar_blocks WHERE id = ?');
            $save->execute([$blockMatches[1]]);
        } else {
            $input = request_data();
            $usageType = $input['usage_type'] ?? '';
            if (!in_array($usageType, ['own_use', 'unavailable'], true)) respond(['error' => 'Ungültige Nutzungsart.'], 422);
            $save = $db->prepare('UPDATE calendar_blocks SET usage_type = ? WHERE id = ?');
            $save->execute([$usageType, $blockMatches[1]]);
        }
        respond(['ok' => true]);
    }

    if ($path === '/calendar/blocks' && $method === 'POST') {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $startDate = $input['start_date'] ?? '';
        $endDate = $input['end_date'] ?? '';
        $description = trim((string)($input['description'] ?? ''));
        $usageType = $input['usage_type'] ?? 'unavailable';
        if (!$propertyId || !valid_date($startDate) || !valid_date($endDate) || $endDate <= $startDate
            || (new DateTimeImmutable($startDate))->diff(new DateTimeImmutable($endDate))->days > 366
            || mb_strlen($description) > 255 || !in_array($usageType, ['own_use', 'unavailable'], true)) {
            respond(['error' => 'Bitte prüfen Sie Zeitraum und Beschreibung der Sperrung.'], 422);
        }
        $db->beginTransaction();
        try {
            $lock = $db->prepare('SELECT id FROM properties WHERE id = ?' . (getenv('DB_DRIVER') === 'sqlite' ? '' : ' FOR UPDATE'));
            $lock->execute([$propertyId]);
            if (!$lock->fetch()) {
                $db->rollBack();
                respond(['error' => 'Ferienwohnung nicht gefunden.'], 404);
            }
            require_property_access($db, $user, (int)$propertyId, 'edit');
            $bookingConflict = $db->prepare('SELECT id FROM bookings WHERE property_id = ? AND arrival < ? AND departure > ? LIMIT 1');
            $bookingConflict->execute([$propertyId, $endDate, $startDate]);
            $blockConflict = $db->prepare('SELECT id FROM calendar_blocks WHERE property_id = ? AND start_date < ? AND end_date > ? LIMIT 1');
            $blockConflict->execute([$propertyId, $endDate, $startDate]);
            if ($bookingConflict->fetchColumn() || $blockConflict->fetchColumn()) {
                $db->rollBack();
                respond(['error' => 'Der Zeitraum überschneidet sich mit einer Buchung oder bestehenden Sperrung.'], 409);
            }
            $insert = $db->prepare('INSERT INTO calendar_blocks (user_id, property_id, start_date, end_date, description, usage_type) VALUES (?, ?, ?, ?, ?, ?)');
            $insert->execute([$userId, $propertyId, $startDate, $endDate, $description, $usageType]);
            $id = (int)$db->lastInsertId();
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['id' => $id], 201);
    }

    if ($path === '/documents' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT d.id, d.property_id, d.document_type,
            COALESCE(NULLIF(d.description, ''), t.description, '') AS description,
            COALESCE(d.document_date, t.transaction_date) AS document_date,
            d.original_name, d.mime_type, d.created_at,
            u.name AS created_by_name, u.avatar_key AS created_by_avatar_key,
            t.kind AS transaction_kind, t.category AS transaction_category, t.amount AS transaction_amount
            FROM documents d JOIN users u ON u.id = d.user_id
            LEFT JOIN document_transactions dt ON dt.document_id = d.id
            LEFT JOIN transactions t ON t.id = dt.transaction_id AND t.property_id = d.property_id
            WHERE d.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND d.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY d.created_at DESC';
        $statement = $db->prepare($query);
        $statement->execute($params);
        respond(['documents' => $statement->fetchAll()]);
    }

    if ($path === '/documents' && $method === 'POST') {
        if (empty($_POST) && empty($_FILES) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
            respond(['error' => 'Der Upload überschreitet das Serverlimit (post_max_size). Bitte eine kleinere Datei wählen oder das PHP-Uploadlimit erhöhen.'], 413);
        }
        $propertyId = filter_var($_POST['property_id'] ?? null, FILTER_VALIDATE_INT);
        $type = trim((string)($_POST['document_type'] ?? ''));
        $description = trim((string)($_POST['description'] ?? ''));
        $documentDate = $_POST['document_date'] ?? '';
        $upload = $_FILES['file'] ?? null;
        $uploadError = is_array($upload) ? ($upload['error'] ?? UPLOAD_ERR_NO_FILE) : UPLOAD_ERR_NO_FILE;
        if (in_array($uploadError, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            respond(['error' => 'Die Datei überschreitet das Uploadlimit (max. 10 MB; gegebenenfalls niedrigeres PHP-Serverlimit).'], 413);
        }
        if ($uploadError === UPLOAD_ERR_PARTIAL) {
            respond(['error' => 'Die Datei wurde nur teilweise übertragen. Bitte erneut hochladen.'], 422);
        }
        if (in_array($uploadError, [UPLOAD_ERR_NO_TMP_DIR, UPLOAD_ERR_CANT_WRITE, UPLOAD_ERR_EXTENSION], true)) {
            error_log('Document upload failed with PHP upload error ' . $uploadError);
            respond(['error' => 'Der Server konnte den Upload nicht speichern. Bitte den Betreiber kontaktieren.'], 500);
        }
        if (!$propertyId || $type === '' || mb_strlen($type) > 80 || mb_strlen($description) > 500
            || ($documentDate !== '' && !valid_date($documentDate)) || !is_array($upload)
            || $uploadError !== UPLOAD_ERR_OK || (int)$upload['size'] <= 0) {
            respond(['error' => 'Bitte prüfen Sie Ferienwohnung, Angaben und Datei (max. 10 MB).'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ((int)$upload['size'] > 10 * 1024 * 1024) {
            respond(['error' => 'Die Datei ist zu groß. Erlaubt sind maximal 10 MB.'], 413);
        }
        $extension = strtolower(pathinfo((string)$upload['name'], PATHINFO_EXTENSION));
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file((string)$upload['tmp_name']);
        $uploadMime = document_upload_mime((string)$upload['tmp_name'], $extension, $mime);
        if ($uploadMime === null) {
            respond(['error' => 'Erlaubt sind PDF, JPG, PNG, XLSX und DOCX.'], 422);
        }
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $documentsDirectory = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents';
        $tenantQuery = $db->prepare('SELECT tenant_id FROM properties WHERE id = ?');
        $tenantQuery->execute([$propertyId]);
        $tenantId = (int)$tenantQuery->fetchColumn();
        $directory = $documentsDirectory . DIRECTORY_SEPARATOR . 'tenant-' . $tenantId . DIRECTORY_SEPARATOR . 'property-' . $propertyId;
        if (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
            respond(['error' => 'Dokumentenspeicher ist nicht verfügbar.'], 500);
        }
        chmod($directory, 0700);
        $key = 'tenant-' . $tenantId . '/property-' . $propertyId . '/' . bin2hex(random_bytes(24)) . '.' . $extension;
        $file = $documentsDirectory . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $key);
        $hash = hash_file('sha256', (string)$upload['tmp_name']);
        if ($hash === false) {
            throw new RuntimeException('Could not hash uploaded document');
        }
        $db->beginTransaction();
        try {
            // Serialize uploads for a property, including legacy documents without a stored hash.
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $propertyLock = $db->prepare('SELECT id FROM properties WHERE id = ?' . $lock);
            $propertyLock->execute([$propertyId]);
            $existing = $db->prepare('SELECT d.id, d.storage_key, h.content_hash FROM documents d LEFT JOIN document_file_hashes h ON h.document_id = d.id WHERE d.property_id = ? AND (h.content_hash = ? OR h.content_hash IS NULL)');
            $existing->execute([$propertyId, $hash]);
            foreach ($existing->fetchAll() as $document) {
                $oldFile = $documentsDirectory . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $document['storage_key']);
                if ($document['content_hash'] === $hash || (is_file($oldFile) && hash_file('sha256', $oldFile) === $hash)) {
                    $db->commit();
                    respond(['id' => (int)$document['id'], 'duplicate' => true]);
                }
            }
            if (!move_uploaded_file((string)$upload['tmp_name'], $file) || !chmod($file, 0600)) {
                throw new RuntimeException('Could not store uploaded document');
            }
            $insert = $db->prepare('INSERT INTO documents (user_id, property_id, document_type, description, document_date, storage_key, original_name, mime_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            $insert->execute([$userId, $propertyId, $type, $description, $documentDate ?: null, $key, basename((string)$upload['name']), $uploadMime]);
            $documentId = (int)$db->lastInsertId();
            $insertHash = $db->prepare('INSERT INTO document_file_hashes (document_id, property_id, content_hash) VALUES (?, ?, ?)');
            $insertHash->execute([$documentId, $propertyId, $hash]);
            record_audit_event($db, $userId, (int)$propertyId, 'document', $documentId, 'created');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if (is_file($file) && !unlink($file)) {
                error_log('Could not remove failed document upload: ' . $key);
            }
            throw $error;
        }
        respond(['id' => $documentId, 'duplicate' => false], 201);
    }

    if (preg_match('#^/documents/(\d+)$#', $path, $matches) === 1 && $method === 'DELETE') {
        $db->beginTransaction();
        $file = null;
        $removedFile = null;
        try {
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $statement = $db->query("SELECT property_id, storage_key FROM documents WHERE id = " . (int)$matches[1] . " AND property_id IN ({$visiblePropertySql})" . $lock);
            $document = $statement->fetch();
            if (!$document) {
                $db->rollBack();
                respond(['error' => 'Dokument nicht gefunden.'], 404);
            }
            require_property_access($db, $user, (int)$document['property_id'], 'edit');
            $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
            $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR . $document['storage_key'];
            if (is_file($file)) {
                $removedFile = $file . '.deleting-' . bin2hex(random_bytes(8));
                if (!rename($file, $removedFile)) {
                    throw new RuntimeException('Could not stage document deletion');
                }
            }
            $delete = $db->prepare('DELETE FROM documents WHERE id = ?');
            $delete->execute([(int)$matches[1]]);
            record_audit_event($db, $userId, (int)$document['property_id'], 'document', (int)$matches[1], 'deleted');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if ($removedFile !== null && is_file($removedFile) && !rename($removedFile, $file)) {
                error_log('Could not restore document after failed deletion');
            }
            throw $error;
        }
        if ($removedFile !== null && !unlink($removedFile)) {
            error_log('Could not remove staged document file: ' . $removedFile);
            respond(['error' => 'Der Archiveintrag wurde gelöscht, die Datei konnte jedoch nicht entfernt werden. Bitte den Betreiber kontaktieren.'], 500);
        }
        respond(['ok' => true]);
    }

    if (preg_match('#^/documents/(\\d+)/extract$#', $path, $matches) === 1 && $method === 'POST') {
        $statement = $db->query("SELECT property_id, storage_key, mime_type FROM documents WHERE id = " . (int)$matches[1] . " AND property_id IN ({$visiblePropertySql})");
        $document = $statement->fetch();
        if (!$document) {
            respond(['error' => 'Dokument nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$document['property_id'], 'edit');
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR . $document['storage_key'];
        if (!is_file($file)) {
            respond(['error' => 'Dokumentendatei wurde nicht gefunden.'], 404);
        }
        $result = extract_invoice_data($file, (string)$document['mime_type'], configured_gemini_model($db));
        if (isset($result['error'])) {
            respond(['error' => 'Der Rechnungsbetrag konnte nicht erkannt werden (' . rtrim($result['error'], '.') . '). Bitte manuell erfassen.'], 422);
        }
        respond(['suggestion' => $result]);
    }

    if (preg_match('#^/documents/(\d+)/download$#', $path, $matches) === 1 && $method === 'GET') {
        $statement = $db->query("SELECT storage_key, original_name, mime_type FROM documents WHERE id = " . (int)$matches[1] . " AND property_id IN ({$visiblePropertySql})");
        $document = $statement->fetch();
        if (!$document) {
            respond(['error' => 'Dokument nicht gefunden.'], 404);
        }
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR . $document['storage_key'];
        if (!is_file($file)) {
            respond(['error' => 'Dokumentendatei wurde nicht gefunden.'], 404);
        }
        header('Content-Type: ' . $document['mime_type']);
        header('Content-Length: ' . filesize($file));
        header('Content-Disposition: attachment; filename="download"; filename*=UTF-8\'\'' . rawurlencode((string)$document['original_name']));
        header('Cache-Control: private, no-store');
        readfile($file);
        exit;
    }

    if ($path === '/property-tax' && $method === 'GET') {
        $statement = $db->query("SELECT s.id, s.property_id, p.name AS property_name, s.annual_amount, s.interval_months, s.next_due FROM property_tax_settings s JOIN properties p ON p.id = s.property_id WHERE s.property_id IN ({$visiblePropertySql}) ORDER BY p.name");
        $payments = $db->query("SELECT id, property_id, payment_date, amount, description FROM property_tax_payments WHERE property_id IN ({$visiblePropertySql}) ORDER BY payment_date DESC");
        respond(['settings' => $statement->fetchAll(), 'payments' => $payments->fetchAll()]);
    }

    if ($path === '/property-tax' && $method === 'POST') {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $amount = filter_var($input['annual_amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $interval = filter_var($input['interval_months'] ?? 12, FILTER_VALIDATE_INT);
        $nextDue = $input['next_due'] ?? '';
        if (!$propertyId || $amount === false || $amount <= 0 || $interval === false || !in_array($interval, [1, 3, 6, 12], true) || !valid_date($nextDue)) {
            respond(['error' => 'Bitte prüfen Sie Grundsteuerbetrag, Intervall und Fälligkeit.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $exists = $db->prepare('SELECT id FROM property_tax_settings WHERE property_id = ?');
        $exists->execute([$propertyId]);
        if ($exists->fetchColumn()) {
            $save = $db->prepare('UPDATE property_tax_settings SET annual_amount = ?, interval_months = ?, next_due = ? WHERE property_id = ?');
            $save->execute([$amount, $interval, $nextDue, $propertyId]);
        } else {
            $save = $db->prepare('INSERT INTO property_tax_settings (user_id, property_id, annual_amount, interval_months, next_due) VALUES (?, ?, ?, ?, ?)');
            $save->execute([$userId, $propertyId, $amount, $interval, $nextDue]);
        }
        respond(['ok' => true], 201);
    }

    if ($path === '/property-tax/payments' && $method === 'POST') {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['payment_date'] ?? '';
        $description = trim((string)($input['description'] ?? 'Grundsteuer'));
        if (!$propertyId || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 255) {
            respond(['error' => 'Bitte prüfen Sie die Zahlungsangaben.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $save = $db->prepare('INSERT INTO property_tax_payments (user_id, property_id, payment_date, amount, description) VALUES (?, ?, ?, ?, ?)');
        $save->execute([$userId, $propertyId, $date, $amount, $description]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if ($path === '/tax/profile' && in_array($method, ['GET', 'PUT'], true)) {
        if ($selectedTenantId === null) {
            respond(['error' => 'Bitte wählen Sie zuerst einen Mandanten aus.'], 422);
        }
        $tenant = tenant_access($db, $user, $selectedTenantId);
        $fields = [
            'client_name' => 160, 'client_address' => 500, 'tax_number' => 80, 'tax_id' => 32,
            'advisor_name' => 160, 'advisor_email' => 254, 'advisor_phone' => 80,
        ];
        if ($method === 'GET') {
            $profile = $db->prepare('SELECT client_name, client_address, tax_number, tax_id, advisor_name, advisor_email, advisor_phone FROM tenant_tax_profiles WHERE tenant_id = ?');
            $profile->execute([$selectedTenantId]);
            $values = $profile->fetch() ?: array_fill_keys(array_keys($fields), '');
            respond(['profile' => $values, 'can_edit' => in_array($tenant['membership_role'], ['owner', 'user'], true)]);
        }
        if (!in_array($tenant['membership_role'], ['owner', 'user'], true)) {
            respond(['error' => 'Für diese Aktion benötigen Sie Bearbeitungsrechte.'], 403);
        }
        $input = request_data();
        $values = [];
        foreach ($fields as $field => $maxLength) {
            $value = $input[$field] ?? '';
            if (!is_string($value) || mb_strlen($value) > $maxLength) {
                respond(['error' => 'Bitte prüfen Sie die Angaben für Mandant und Steuerberater.'], 422);
            }
            $values[$field] = trim($value);
        }
        if ($values['advisor_email'] !== '' && !filter_var($values['advisor_email'], FILTER_VALIDATE_EMAIL)) {
            respond(['error' => 'Bitte geben Sie eine gültige E-Mail-Adresse des Steuerberaters ein.'], 422);
        }
        $columns = implode(', ', array_keys($fields));
        $placeholders = implode(', ', array_fill(0, count($fields) + 1, '?'));
        $updates = implode(', ', array_map(static fn(string $field): string => "$field = VALUES($field)", array_keys($fields)));
        $sqliteUpdates = implode(', ', array_map(static fn(string $field): string => "$field = excluded.$field", array_keys($fields)));
        $sql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
            ? "INSERT INTO tenant_tax_profiles (tenant_id, $columns) VALUES ($placeholders) ON CONFLICT(tenant_id) DO UPDATE SET $sqliteUpdates"
            : "INSERT INTO tenant_tax_profiles (tenant_id, $columns) VALUES ($placeholders) ON DUPLICATE KEY UPDATE $updates";
        $db->prepare($sql)->execute([$selectedTenantId, ...array_values($values)]);
        respond(['profile' => $values]);
    }

    if ($path === '/tax/euer' && $method === 'GET') {
        $year = filter_var($_GET['year'] ?? date('Y'), FILTER_VALIDATE_INT);
        $propertyId = isset($_GET['property_id']) ? filter_var($_GET['property_id'], FILTER_VALIDATE_INT) : null;
        if ($year === false || $year < 2000 || $year > 2100) {
            respond(['error' => 'Ungültiges Steuerjahr.'], 422);
        }
        if ($propertyId !== null && ($propertyId === false || $propertyId < 1)) {
            respond(['error' => 'Ungültige Ferienwohnung.'], 422);
        }
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        respond(build_tax_report($db, $propertyFilter, $year));
    }

    if ($path === '/analytics' && $method === 'GET') {
        $group = $_GET['group'] ?? 'month';
        if (!in_array($group, ['day', 'week', 'month', 'quarter', 'year'], true)) {
            respond(['error' => 'Ungültige Zeitgruppierung.'], 422);
        }
        $from = $_GET['from'] ?? (new DateTimeImmutable('first day of this month'))->modify('-11 months')->format('Y-m-d');
        $to = $_GET['to'] ?? (new DateTimeImmutable('today'))->format('Y-m-d');
        if (!valid_date($from) || !valid_date($to) || $from > $to
            || (new DateTimeImmutable($from))->diff(new DateTimeImmutable($to))->days > 3660) {
            respond(['error' => 'Bitte wählen Sie einen gültigen Zeitraum bis maximal zehn Jahre.'], 422);
        }
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $query = "SELECT transaction_date, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date <= ?";
        $params = [$from, $to];
        $query .= ' GROUP BY transaction_date, kind ORDER BY transaction_date';
        $statement = $db->prepare($query);
        $statement->execute($params);
        $rows = [];
        foreach ($statement->fetchAll() as $row) {
            $rows[] = [(string)$row['transaction_date'], $row['kind'], (float)$row['total']];
        }
        foreach (fixed_expense_rows($db, $propertyFilter, $from, $to) as $row) {
            $rows[] = [$row['transaction_date'], $row['kind'], $row['total']];
        }
        $points = [];
        foreach ($rows as [$rowDate, $rowKind, $rowTotal]) {
            $date = new DateTimeImmutable($rowDate);
            $key = match ($group) {
                'day' => $date->format('Y-m-d'),
                'week' => $date->setISODate((int)$date->format('o'), (int)$date->format('W'))->format('Y-m-d'),
                'month' => $date->format('Y-m'),
                'quarter' => $date->format('Y') . '-Q' . (string)ceil((int)$date->format('n') / 3),
                'year' => $date->format('Y'),
            };
            $points[$key] ??= ['period' => $key, 'income' => 0.0, 'expense' => 0.0];
            $points[$key][$rowKind] += $rowTotal;
        }
        ksort($points);
        foreach ($points as &$point) {
            $point['income'] = round($point['income'], 2);
            $point['expense'] = round($point['expense'], 2);
        }
        unset($point);
        respond(['from' => $from, 'to' => $to, 'group' => $group, 'points' => array_values($points)]);
    }

    if ($path === '/forecast' && $method === 'GET') {
        $forecastMethod = $_GET['method'] ?? 'average';
        if (!in_array($forecastMethod, ['average', 'seasonal', 'ai'], true)) {
            respond(['error' => 'Ungültiges Prognoseverfahren.'], 422);
        }
        $forecastYears = isset($_GET['years']) ? filter_var($_GET['years'], FILTER_VALIDATE_INT) : 3;
        if ($forecastYears === false || $forecastYears < 1 || $forecastYears > 5) {
            respond(['error' => 'Bitte wählen Sie einen Prognosezeitraum zwischen einem und fünf Jahren.'], 422);
        }
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $query = "SELECT DATE_FORMAT(transaction_date, '%Y-%m') AS period, MONTH(transaction_date) AS month_number, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date < ? GROUP BY period, month_number, kind ORDER BY period";
        if (getenv('DB_DRIVER') === 'sqlite') {
            $query = "SELECT strftime('%Y-%m', transaction_date) AS period, CAST(strftime('%m', transaction_date) AS INTEGER) AS month_number, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date < ? GROUP BY period, month_number, kind ORDER BY period";
        }
        $since = (new DateTimeImmutable('first day of this month'))->modify('-35 months')->format('Y-m-d');
        $params = [$since, (new DateTimeImmutable('first day of next month'))->format('Y-m-d')];
        $statement = $db->prepare($query);
        $statement->execute($params);
        $history = [];
        $historyEnd = (new DateTimeImmutable('first day of next month'))->setTime(0, 0);
        for ($month = new DateTimeImmutable($since); $month < $historyEnd; $month = $month->modify('+1 month')) {
            $period = $month->format('Y-m');
            $history[$period] = ['month_number' => (int)$month->format('n'), 'income' => 0.0, 'expense' => 0.0];
        }
        foreach ($statement->fetchAll() as $row) {
            $period = (string)$row['period'];
            if (isset($history[$period])) {
                $history[$period][$row['kind']] = (float)$row['total'];
            }
        }
        foreach (fixed_expense_rows($db, $propertyFilter, $since, $historyEnd->modify('-1 day')->format('Y-m-d')) as $row) {
            if ($row['source'] === 'recurring') {
                $period = substr($row['transaction_date'], 0, 7);
                $history[$period]['expense'] = max(0, $history[$period]['expense'] - $row['total']);
            }
        }
        $average = ['income' => 0.0, 'expense' => 0.0];
        $seasonal = [];
        foreach ($history as $monthData) {
            foreach (['income', 'expense'] as $kind) {
                $average[$kind] += $monthData[$kind];
                $seasonal[$monthData['month_number']][$kind][] = $monthData[$kind];
            }
        }
        $historyCount = max(1, count($history));
        $average = array_map(static fn(float $sum): float => $sum / $historyCount, $average);
        $start = new DateTimeImmutable('first day of next month');
        $lastMonth = new DateTimeImmutable(sprintf('%04d-12-01', (int)$start->format('Y') + $forecastYears - 1));
        $monthCount = max(0, ((int)$lastMonth->format('Y') - (int)$start->format('Y')) * 12
            + (int)$lastMonth->format('n') - (int)$start->format('n') + 1);
        $fixedForecast = fixed_costs_by_month($db, $propertyFilter, $start->format('Y-m'), $lastMonth->format('Y-m'));
        $aiMonths = null;
        $aiSummary = null;
        if ($forecastMethod === 'ai') {
            $apiKey = getenv('GEMINI_API_KEY') ?: '';
            if ($apiKey === '') {
                respond(['error' => 'Für die KI-Prognose muss GEMINI_API_KEY auf dem Server gesetzt sein.'], 503);
            }
            $aiHistory = [];
            foreach ($history as $historyPeriod => $monthData) {
                $aiHistory[] = ['period' => $historyPeriod, 'income' => round($monthData['income'], 2), 'expense' => round($monthData['expense'], 2)];
            }
            $aiPeriods = [];
            for ($offset = 0; $offset < $monthCount; $offset++) {
                $aiPeriods[] = $start->modify("+{$offset} months")->format('Y-m');
            }
            $aiResult = ai_forecast_with_gemini($aiHistory, $aiPeriods, $apiKey, configured_gemini_model($db));
            if (isset($aiResult['error'])) {
                respond(['error' => $aiResult['error']], 502);
            }
            $aiMonths = $aiResult['months'];
            $aiSummary = $aiResult['summary'];
        }
        $forecast = [];
        for ($offset = 0; $offset < $monthCount; $offset++) {
            $monthDate = $start->modify("+{$offset} months");
            $monthNumber = (int)$monthDate->format('n');
            $period = $monthDate->format('Y-m');
            $recurringAmount = $fixedForecast[$period]['recurring'] ?? 0.0;
            $loanAmount = $fixedForecast[$period]['loans'] ?? 0.0;
            $point = ['period' => $period, 'income' => 0.0, 'expense' => 0.0, 'recurring_expenses' => round($recurringAmount, 2), 'loan_payments' => round($loanAmount, 2)];
            foreach (['income', 'expense'] as $kind) {
                if ($aiMonths !== null) {
                    $point[$kind] = $aiMonths[$period][$kind];
                    continue;
                }
                $values = $seasonal[$monthNumber][$kind] ?? [];
                $point[$kind] = round($forecastMethod === 'seasonal' && count($values) > 0 ? array_sum($values) / count($values) : $average[$kind], 2);
            }
            $point['expense'] = round($point['expense'] + $recurringAmount + $loanAmount, 2);
            $forecast[] = $point;
        }
        $annualForecast = [];
        $currentYear = (int)date('Y');
        for ($offset = 0; $offset < $forecastYears; $offset++) {
            $year = $currentYear + $offset;
            $annualForecast[$year] = ['year' => $year, 'income' => 0.0, 'expense' => 0.0];
        }
        $actualStart = sprintf('%04d-01-01', $currentYear);
        $actualEnd = (new DateTimeImmutable('today'))->format('Y-m-d');
        $actualQuery = $db->prepare("SELECT kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date <= ? GROUP BY kind");
        $actualQuery->execute([$actualStart, $actualEnd]);
        foreach ($actualQuery->fetchAll() as $row) {
            $annualForecast[$currentYear][$row['kind']] = (float)$row['total'];
        }
        foreach ($forecast as $point) {
            $year = (int)substr($point['period'], 0, 4);
            if (isset($annualForecast[$year])) {
                $annualForecast[$year]['income'] += $point['income'];
                $annualForecast[$year]['expense'] += $point['expense'];
            }
        }
        foreach ($annualForecast as &$yearly) {
            $yearly['income'] = round($yearly['income'], 2);
            $yearly['expense'] = round($yearly['expense'], 2);
            $yearly['profit'] = round($yearly['income'] - $yearly['expense'], 2);
        }
        unset($yearly);
        respond([
            'method' => $forecastMethod,
            'history_months' => count($history),
            'forecast_years' => $forecastYears,
            'forecast' => $forecast,
            'annual_forecast' => array_values($annualForecast),
            'ai_summary' => $aiSummary,
        ]);
    }

    if ($path === '/export.euer.csv' && $method === 'GET') {
        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT) ?: (int)date('Y');
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($year < 2000 || $year > 2100) {
            respond(['error' => 'Ungültiges Steuerjahr.'], 422);
        }
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $query = "SELECT t.transaction_date, p.name, t.kind, t.category, t.amount, t.description FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.property_id IN ({$propertyFilter}) AND t.transaction_date >= ? AND t.transaction_date < ? ORDER BY t.transaction_date";
        $statement = $db->prepare($query);
        $statement->execute([sprintf('%04d-01-01', $year), sprintf('%04d-01-01', $year + 1)]);
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="euer-' . $year . '.csv"');
        header('Cache-Control: private, no-store');
        $output = fopen('php://output', 'w');
        fwrite($output, "\xEF\xBB\xBF");
        fputcsv($output, ['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Betrag', 'Beschreibung'], ';');
        $writeRow = static function (array $row) use ($output): void {
            foreach ([1, 3, 5] as $index) {
                if (preg_match('/^[\x00-\x20]*[=+\-@]/', (string)($row[$index] ?? ''))) {
                    $row[$index] = "'" . $row[$index];
                }
            }
            fputcsv($output, $row, ';');
        };
        while ($row = $statement->fetch(PDO::FETCH_NUM)) {
            $row[2] = $row[2] === 'income' ? 'Einnahme' : 'Ausgabe';
            $writeRow($row);
        }
        $taxPayments = $db->prepare("SELECT tp.property_id, p.name, tp.payment_date, tp.amount, tp.description FROM property_tax_payments tp JOIN properties p ON p.id = tp.property_id WHERE tp.property_id IN ({$propertyFilter}) AND tp.payment_date >= ? AND tp.payment_date < ?");
        $taxPayments->execute([sprintf('%04d-01-01', $year), sprintf('%04d-01-01', $year + 1)]);
        $duplicateTaxPayment = $db->prepare("SELECT id FROM transactions WHERE property_id = ? AND kind = 'expense' AND category = 'Grundsteuer' AND transaction_date = ? AND amount = ? LIMIT 1");
        while ($payment = $taxPayments->fetch()) {
            $duplicateTaxPayment->execute([(int)$payment['property_id'], $payment['payment_date'], $payment['amount']]);
            if (!$duplicateTaxPayment->fetchColumn()) {
                $writeRow([$payment['payment_date'], $payment['name'], 'Ausgabe', 'Grundsteuer', $payment['amount'], $payment['description']]);
            }
        }
        $properties = $db->query("SELECT name, purchase_price, building_price, inventory_price, purchase_date, building_share, depreciation_rate FROM properties WHERE id IN ({$propertyFilter})");
        foreach ($properties->fetchAll() as $property) {
            if (!$property['purchase_date'] || substr((string)$property['purchase_date'], 0, 4) > (string)$year) {
                continue;
            }
            $depreciation = calculate_afa($property, $year);
            $writeRow([sprintf('%04d-12-31', $year), $property['name'], 'Ausgabe', 'AfA', $depreciation['year_afa'], 'Jahresabschreibung']);
        }
        fclose($output);
        exit;
    }

    if ($path === '/dashboard' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        $today = new DateTimeImmutable('today');
        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        $month = filter_input(INPUT_GET, 'month', FILTER_VALIDATE_INT);
        $year = $year !== false && $year !== null && $year >= 2000 && $year <= 2100 ? $year : (int)$today->format('Y');
        $month = $month !== false && $month !== null && $month >= 1 && $month <= 12 ? $month : (int)$today->format('m');
        $monthStart = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $currentMonth = $monthStart->format('Y-m-d');
        $nextMonth = $monthStart->modify('+1 month')->format('Y-m-d');
        $yearStart = $monthStart->setDate($year, 1, 1)->format('Y-m-d');
        $nextYear = $monthStart->setDate($year + 1, 1, 1)->format('Y-m-d');
        $query = "SELECT
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date = CURRENT_DATE THEN amount ELSE 0 END), 0) AS income_today,
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS income_month,
            COALESCE(SUM(CASE WHEN kind = 'expense' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS expense_month,
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS income_year,
            COALESCE(SUM(CASE WHEN kind = 'expense' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS expense_year
            FROM transactions WHERE property_id IN ({$propertyFilter})";
        $statement = $db->prepare($query);
        $params = [$currentMonth, $nextMonth, $currentMonth, $nextMonth, $yearStart, $nextYear, $yearStart, $nextYear];
        $statement->execute($params);
        $totals = $statement->fetch();

        $fixedCosts = fixed_costs_by_month($db, $propertyFilter, sprintf('%04d-01', $year), sprintf('%04d-12', $year));
        $monthKey = $monthStart->format('Y-m');
        $totals['expense_booked_month'] = $totals['expense_month'];
        $totals['expense_recurring_month'] = round($fixedCosts[$monthKey]['recurring'], 2);
        $totals['expense_loans_month'] = round($fixedCosts[$monthKey]['loans'], 2);
        $totals['expense_month'] = round((float)$totals['expense_month'] + $totals['expense_recurring_month'] + $totals['expense_loans_month'], 2);
        $totals['expense_year'] = round((float)$totals['expense_year'] + array_sum(array_column($fixedCosts, 'recurring')) + array_sum(array_column($fixedCosts, 'loans')), 2);

        $balanceQuery = "SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount ELSE -amount END), 0) AS profit FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date <= ?";
        $balance = $db->prepare($balanceQuery);
        $balance->execute([$today->format('Y-m-d')]);
        $totals['profit'] = $balance->fetchColumn();
        $firstFixed = $db->query("SELECT MIN(d) FROM (SELECT start_date AS d FROM loans WHERE closed_on IS NULL AND property_id IN ({$propertyFilter}) UNION ALL SELECT start_date FROM recurring_expenses WHERE active = 1 AND property_id IN ({$propertyFilter})) x")->fetchColumn();
        if ($firstFixed) {
            $fixedToDate = fixed_expense_rows($db, $propertyFilter, (string)$firstFixed, $today->format('Y-m-d'));
            $totals['profit'] = round((float)$totals['profit'] - array_sum(array_column($fixedToDate, 'total')), 2);
        }

        $loanQuery = "SELECT COALESCE(SUM(l.principal), 0) AS loan_balance FROM loans l WHERE l.closed_on IS NULL AND l.property_id IN ({$propertyFilter})";
        $loans = $db->query($loanQuery);
        $totals['loan_balance'] = $loans->fetchColumn();

        $chartStart = (new DateTimeImmutable('first day of this month'))->modify('-11 months')->format('Y-m-d');
        $monthExpression = getenv('DB_DRIVER') === 'sqlite'
            ? "strftime('%Y-%m', transaction_date)"
            : "DATE_FORMAT(transaction_date, '%Y-%m')";
        $monthlyQuery = "SELECT {$monthExpression} AS month, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date <= ? GROUP BY month, kind ORDER BY month";
        $monthly = $db->prepare($monthlyQuery);
        $monthly->execute([$chartStart, $today->format('Y-m-d')]);
        $monthlyRows = [];
        foreach ($monthly->fetchAll() as $row) {
            $monthlyRows[$row['month'] . ':' . $row['kind']] = $row;
        }
        foreach (fixed_expense_rows($db, $propertyFilter, $chartStart, $today->format('Y-m-d')) as $row) {
            $period = substr($row['transaction_date'], 0, 7);
            $key = $period . ':expense';
            $monthlyRows[$key] ??= ['month' => $period, 'kind' => 'expense', 'total' => 0.0];
            $monthlyRows[$key]['total'] = round((float)$monthlyRows[$key]['total'] + $row['total'], 2);
        }
        ksort($monthlyRows);
        respond(['totals' => $totals, 'monthly' => array_values($monthlyRows)]);
    }

    if ($path === '/export.csv' && $method === 'GET') {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="finanzen.csv"');
        header('Cache-Control: no-store');
        $output = fopen('php://output', 'w');
        fwrite($output, "\xEF\xBB\xBF");
        fputcsv($output, ['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Label', 'Betrag', 'Beschreibung'], ';');
        $exportLabels = [];
        $labelStatement = $db->query("SELECT tl.transaction_id, tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id WHERE t.property_id IN ({$visiblePropertySql}) ORDER BY tl.position, tl.label");
        while ($labelRow = $labelStatement->fetch()) {
            $exportLabels[$labelRow['transaction_id']][] = $labelRow['label'];
        }
        $statement = $db->query("SELECT t.transaction_date, p.name, t.kind, t.category, t.label, t.amount, t.description, t.id FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.property_id IN ({$visiblePropertySql}) ORDER BY t.transaction_date DESC");
        while ($row = $statement->fetch(PDO::FETCH_NUM)) {
            $transactionId = array_pop($row);
            $row[4] = implode(', ', $exportLabels[$transactionId] ?? []);
            $row[2] = $row[2] === 'income' ? 'Einnahme' : 'Ausgabe';
            foreach ([1, 3, 4, 6] as $index) {
                if (preg_match('/^[\x00-\x20]*[=+\-@]/', (string)$row[$index])) {
                    $row[$index] = "'" . $row[$index];
                }
            }
            fputcsv($output, $row, ';');
        }
        fclose($output);
        exit;
    }

    respond(['error' => 'Endpunkt nicht gefunden.'], 404);
} catch (DomainException $error) {
    if ($db->inTransaction()) $db->rollBack();
    respond(['error' => $error->getMessage()], in_array($error->getCode(), [403, 404, 405, 409, 422], true) ? $error->getCode() : 422);
} catch (Throwable $error) {
    error_log($error->getMessage());
    if (isset($failure) && preg_match('#^/oauth/(google|microsoft)/callback$#', $path) === 1) {
        $failure('server_error');
    }
    respond(['error' => 'Die Anfrage konnte nicht verarbeitet werden.'], 500);
}
