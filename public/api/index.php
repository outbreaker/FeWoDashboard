<?php
declare(strict_types=1);

require __DIR__ . '/bootstrap.php';
require __DIR__ . '/invoice_ocr.php';
require __DIR__ . '/document_helpers.php';
require __DIR__ . '/finance_helpers.php';
require __DIR__ . '/tax_report.php';
require __DIR__ . '/travel_helpers.php';
require __DIR__ . '/oauth_helpers.php';
require __DIR__ . '/registration_security.php';
require __DIR__ . '/tenant_helpers.php';
require __DIR__ . '/audit_helpers.php';
require __DIR__ . '/transaction_routes.php';
require __DIR__ . '/recurring_expense_routes.php';
require __DIR__ . '/loan_routes.php';
require __DIR__ . '/document_routes.php';
require __DIR__ . '/tax_routes.php';
require __DIR__ . '/analytics_routes.php';
require __DIR__ . '/dashboard_routes.php';
require __DIR__ . '/auth_check.php';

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
$sessionLifetime = 60 * 60 * 24 * 90;
ini_set('session.use_strict_mode', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_samesite', 'Lax');
ini_set('session.gc_maxlifetime', (string)$sessionLifetime);
session_set_cookie_params([
    'lifetime' => $sessionLifetime,
    'path' => $appBasePath === '' ? '/' : $appBasePath . '/',
    'secure' => getenv('APP_ENV') === 'production' || (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    'httponly' => true,
    'samesite' => 'Lax',
]);
$sessionStorage = getenv('APP_STORAGE_PATH');
if ($sessionStorage !== false && $sessionStorage !== '') {
    $sessionDirectory = rtrim($sessionStorage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'sessions';
    if ((!is_dir($sessionDirectory) && !@mkdir($sessionDirectory, 0700, true) && !is_dir($sessionDirectory))
        || !is_writable($sessionDirectory)) {
        error_log('Configured session storage is unavailable; using PHP default session storage.');
    } elseif (session_save_path($sessionDirectory) === false) {
        error_log('Could not configure the application session storage; using PHP default session storage.');
    }
}
session_start();
auth_check($appBasePath);

function calculate_afa(array $property, int $year): array
{
    $buildingPrice = array_key_exists('building_price', $property) && $property['building_price'] !== null
        ? (float)$property['building_price']
        : (float)$property['purchase_price'] * (float)$property['building_share'] / 100;
    $base = $buildingPrice;
    $annual = $base * (float)$property['depreciation_rate'] / 100;
    $afaStartDate = $property['afa_start_date'] ?? null;
    if (!is_string($afaStartDate) || !valid_date($afaStartDate) || $year < (int)substr($afaStartDate, 0, 4)) {
        // Without a handover date (AfA start) no depreciation is calculated yet.
        return [
            'annual_afa' => round($annual, 2),
            'year_afa' => 0.0,
            'cumulative_afa' => 0.0,
            'remaining_depreciable' => round(max(0, $base), 2),
        ];
    }
    $startYear = (int)substr($afaStartDate, 0, 4);
    $startMonth = (int)substr($afaStartDate, 5, 2);
    $firstYear = $annual * (13 - $startMonth) / 12;
    $elapsedYears = $year - $startYear;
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
        if ($sessionUser && $sessionUser['account_status'] === 'active'
            && (int)$sessionUser['session_version'] === $storedSessionVersion) {
            $sessionVersion = (int)$sessionUser['session_version'];
            $sessionUser['id'] = (int)$sessionUser['id'];
            $sessionUser['can_create_properties'] = (bool)$sessionUser['can_create_properties'];
            unset($sessionUser['session_version']);
            $_SESSION['user'] = $sessionUser;
            $_SESSION['user']['session_version'] = $sessionVersion;
            if (remember_cookie_token($appBasePath) === null) {
                remember_issue(database(), $sessionUser['id'], $sessionVersion, $appBasePath);
            }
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

// Der Google-Callback kommt als Formular-POST von accounts.google.com und nutzt stattdessen g_csrf_token.
if (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true) && $path !== '/login_callback.php') {
    require_csrf();
}

if ($path === '/oauth/acknowledgements' && $method === 'POST') {
    $input = request_data();
    $db = database();
    cleanup_unverified_accounts($db);
    $ipHash = registration_ip_hash();
    if (!registration_attempt_allowed($db, $ipHash)) {
        respond(['error' => 'Zu viele Registrierungsversuche. Bitte versuche es in 15 Minuten erneut.'], 429);
    }
    if (($input['privacy_policy_accepted'] ?? null) !== true || ($input['usage_notice_accepted'] ?? null) !== true) {
        registration_security_event($db, 'registration_validation_failed', $ipHash);
        respond(['error' => 'Bitte bestätigen Sie die Datenschutzerklärung und den Nutzungshinweis.'], 422);
    }
    if (!is_string($input['captcha_token'] ?? null) || !verify_registration_captcha($input['captcha_token'])) {
        registration_security_event($db, 'registration_captcha_failed', $ipHash);
        respond(['error' => 'Die Bot-Prüfung ist fehlgeschlagen. Bitte versuche es erneut.'], 422);
    }
    $_SESSION['oauth_legal_acknowledgements'] = true;
    $_SESSION['oauth_registration_captcha_at'] = time();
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
    if ($intent === 'register' && (!is_int($_SESSION['oauth_registration_captcha_at'] ?? null)
        || time() - $_SESSION['oauth_registration_captcha_at'] > 300)) {
        unset($_SESSION['oauth_legal_acknowledgements'], $_SESSION['oauth_registration_captcha_at']);
        respond(['error' => 'Bitte wiederhole die Bot-Prüfung für die Registrierung.'], 422);
    }
    unset($_SESSION['oauth_legal_acknowledgements'], $_SESSION['oauth_registration_captcha_at']);
    $clientId = getenv(strtoupper($provider) . '_CLIENT_ID') ?: '';
    $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
    $clientSecret = getenv(strtoupper($provider) . '_CLIENT_SECRET') ?: '';
    if ($clientId === '' || $clientSecret === '' || $appUrl === '') {
        respond(['error' => 'Dieser Anmeldedienst ist nicht konfiguriert.'], 404);
    }
    $providerBase = $provider === 'google'
        ? ['authorize' => 'https://accounts.google.com/o/oauth2/v2/auth']
        : ['authorize' => 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'];
    $returnView = $_GET['view'] ?? '';
    $returnViews = ['overview', 'properties', 'finances', 'loans', 'bookings', 'documents', 'tax', 'admin', 'settings', 'tenants'];
    if (!is_string($returnView) || !in_array($returnView, $returnViews, true)) $returnView = '';
    $state = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $verifier = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
    $_SESSION['oauth_state'][$provider] = ['state' => $state, 'verifier' => $verifier, 'created_at' => time(), 'intent' => $intent, 'view' => $returnView];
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
        cleanup_unverified_accounts($db);
        $admins = (int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
        respond([
            'admin_setup_required' => $admins === 0,
            'admin_registration_available' => (getenv('ADMIN_REGISTRATION_CODE') ?: '') !== '',
            'registration_enabled' => $admins === 0 || registration_enabled($db),
            'turnstile_site_key' => getenv('TURNSTILE_SITE_KEY') ?: '',
            'google_identity' => getenv('GOOGLE_CLIENT_ID') && getenv('APP_URL') ? [
                'client_id' => getenv('GOOGLE_CLIENT_ID'),
                'login_uri' => rtrim((string)getenv('APP_URL'), '/') . '/api/login_callback.php',
            ] : null,
        ]);
    }

    if ($path === '/email-verification/confirm' && $method === 'GET') {
        cleanup_unverified_accounts($db);
        $token = $_GET['token'] ?? '';
        $verified = false;
        if (is_string($token) && preg_match('/^[A-Za-z0-9_-]{43}$/', $token) === 1) {
            $db->beginTransaction();
            try {
                $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
                $lookup = $db->prepare('SELECT id, user_id FROM email_verification_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?');
                $lookup->execute([hash('sha256', $token), (new DateTimeImmutable())->format('Y-m-d H:i:s')]);
                $verification = $lookup->fetch();
                if ($verification) {
                    $usedAt = (new DateTimeImmutable())->format('Y-m-d H:i:s');
                    $consume = $db->prepare('UPDATE email_verification_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL');
                    $consume->execute([$usedAt, (int)$verification['id']]);
                    $activate = $db->prepare("UPDATE users SET email_verified_at = ?, account_status = 'active' WHERE id = ? AND email_verified_at IS NULL AND account_status IN ('pending', 'active')");
                    $activate->execute([$usedAt, (int)$verification['user_id']]);
                    $verified = $consume->rowCount() === 1 && $activate->rowCount() === 1;
                }
                $db->commit();
            } catch (Throwable $error) {
                if ($db->inTransaction()) $db->rollBack();
                throw $error;
            }
        }
        if ($verified) {
            registration_security_event($db, 'email_verified', registration_ip_hash());
        } else {
            registration_security_event($db, 'email_verification_failed', registration_ip_hash());
        }
        $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
        if ($appUrl !== '') {
            header('Location: ' . $appUrl . '/?email_verified=' . ($verified ? '1' : '0'), true, 303);
            exit;
        }
        respond(['verified' => $verified], $verified ? 200 : 422);
    }

    if ($path === '/email-verification/resend' && $method === 'POST') {
        $input = request_data();
        $ipHash = registration_ip_hash();
        if (!registration_attempt_allowed($db, $ipHash)) {
            respond(['error' => 'Zu viele Registrierungsversuche. Bitte versuche es in 15 Minuten erneut.'], 429);
        }
        if (!is_string($input['captcha_token'] ?? null) || !verify_registration_captcha($input['captcha_token'])) {
            registration_security_event($db, 'registration_captcha_failed', $ipHash);
            respond(['error' => 'Die Bot-Prüfung ist fehlgeschlagen. Bitte versuche es erneut.'], 422);
        }
        $email = strtolower(trim((string)($input['email'] ?? '')));
        if (filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $lookup = $db->prepare("SELECT id FROM users WHERE email = ? AND account_status IN ('pending', 'active') AND email_verified_at IS NULL");
            $lookup->execute([$email]);
            $accountId = $lookup->fetchColumn();
            if ($accountId !== false) {
                $token = null;
                $verificationName = '';
                $db->beginTransaction();
                try {
                    $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
                    $account = $db->prepare("SELECT id, name FROM users WHERE id = ? AND email = ? AND account_status IN ('pending', 'active') AND email_verified_at IS NULL");
                    $account->execute([(int)$accountId, $email]);
                    $accountDetails = $account->fetch();
                    if ($accountDetails !== false) {
                        $verificationName = (string)$accountDetails['name'];
                        $cutoff = (new DateTimeImmutable('-24 hours'))->format('Y-m-d H:i:s');
                        $recent = $db->prepare('SELECT COUNT(*) FROM email_verification_tokens WHERE user_id = ? AND created_at >= ?');
                        $recent->execute([(int)$accountId, $cutoff]);
                        if ((int)$recent->fetchColumn() < 3) {
                            $usedAt = (new DateTimeImmutable())->format('Y-m-d H:i:s');
                            $db->prepare('UPDATE email_verification_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL')->execute([$usedAt, (int)$accountId]);
                            $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
                            $insert = $db->prepare('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)');
                            $insert->execute([(int)$accountId, hash('sha256', $token), (new DateTimeImmutable('+24 hours'))->format('Y-m-d H:i:s')]);
                            registration_security_event($db, 'verification_resend_requested', $ipHash);
                        } else {
                            registration_security_event($db, 'verification_resend_rate_limited', $ipHash);
                        }
                    }
                    $db->commit();
                } catch (Throwable $error) {
                    if ($db->inTransaction()) $db->rollBack();
                    throw $error;
                }
                if ($token !== null && !send_email_verification($email, $token, $verificationName)) {
                    registration_security_event($db, 'verification_email_failed', $ipHash);
                    error_log('Registration verification email could not be sent.');
                }
            }
        }
        respond(['message' => 'Falls ein unbestätigtes Konto zu dieser Adresse besteht, wurde ein neuer Bestätigungslink versendet.']);
    }

    if (preg_match('#^/oauth/(google|microsoft)/callback$#', $path, $matches) === 1 && $method === 'GET') {
        $provider = $matches[1];
        $oauthState = $_SESSION['oauth_state'][$provider] ?? null;
        unset($_SESSION['oauth_state'][$provider]);
        $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
        $returnView = is_array($oauthState) && is_string($oauthState['view'] ?? null)
            && in_array($oauthState['view'], ['overview', 'properties', 'finances', 'loans', 'bookings', 'documents', 'tax', 'admin', 'settings', 'tenants'], true)
            ? $oauthState['view'] : '';
        $returnQuery = $returnView !== '' ? '&view=' . rawurlencode($returnView) : '';
        $failure = static function (string $reason) use ($appUrl, $provider, $returnQuery, $oauthState, $db): never {
            if (($oauthState['intent'] ?? '') === 'register') {
                registration_security_event($db, 'oauth_registration_failed', registration_ip_hash());
            }
            error_log('OAuth ' . $provider . ' failed: ' . $reason);
            header('Location: ' . $appUrl . '/?oauth=failed&reason=' . rawurlencode($reason) . $returnQuery, true, 302);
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
            if ($registering) {
                registration_security_event($db, 'oauth_registration_verified', registration_ip_hash());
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
            if ($oauthUser['account_status'] !== 'active') {
                $failure('account_disabled');
            }
        }
        session_regenerate_id(true);
        $oauthUser['id'] = (int)$oauthUser['id'];
        $oauthUser['can_create_properties'] = (bool)$oauthUser['can_create_properties'];
        $_SESSION['user'] = $oauthUser;
        remember_issue($db, $oauthUser['id'], (int)$oauthUser['session_version'], $appBasePath);
        header('Location: ' . $appUrl . '/' . ($returnView !== '' ? '?view=' . rawurlencode($returnView) : ''), true, 302);
        exit;
    }

    if ($path === '/register' && $method === 'POST') {
        cleanup_unverified_accounts($db);
        $ipHash = registration_ip_hash();
        if (!registration_attempt_allowed($db, $ipHash)) {
            respond(['error' => 'Zu viele Registrierungsversuche. Bitte versuche es in 15 Minuten erneut.'], 429);
        }
        $input = request_data();
        if (($input['privacy_policy_accepted'] ?? null) !== true || ($input['usage_notice_accepted'] ?? null) !== true) {
            registration_security_event($db, 'registration_validation_failed', $ipHash);
            respond(['error' => 'Bitte bestätigen Sie die Datenschutzerklärung und den Nutzungshinweis.'], 422);
        }
        if (!is_string($input['captcha_token'] ?? null) || !verify_registration_captcha($input['captcha_token'])) {
            registration_security_event($db, 'registration_captcha_failed', $ipHash);
            respond(['error' => 'Die Bot-Prüfung ist fehlgeschlagen. Bitte versuche es erneut.'], 422);
        }
        $name = trim((string)($input['name'] ?? ''));
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $password = (string)($input['password'] ?? '');
        $passwordConfirmation = $input['password_confirmation'] ?? null;
        if ($name === '' || mb_strlen($name) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || strlen($password) < 12 || strlen($password) > 200
            || !is_string($passwordConfirmation) || !hash_equals($password, $passwordConfirmation)) {
            registration_security_event($db, 'registration_validation_failed', $ipHash);
            respond(['error' => 'Bitte geben Sie einen Namen, eine gültige E-Mail-Adresse sowie zwei übereinstimmende Passworteingaben mit mindestens 12 Zeichen ein.'], 422);
        }
        $breachCount = password_breach_count($password);
        if ($breachCount === null) {
            registration_security_event($db, 'password_breach_check_failed', $ipHash);
            respond(['error' => 'Die Passwort-Sicherheitsprüfung ist derzeit nicht verfügbar. Bitte versuche es später erneut.'], 503);
        }
        if ($breachCount > 0) {
            registration_security_event($db, 'compromised_password_rejected', $ipHash);
            respond(['error' => 'Dieses Passwort wurde bereits in einem Datenleck gefunden. Bitte wähle ein anderes Passwort.'], 422);
        }
        $db->beginTransaction();
        try {
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            if (login_email_in_use($db, $email)) {
                $db->rollBack();
                registration_security_event($db, 'duplicate_registration_rejected', $ipHash);
                respond(['error' => 'Für diese E-Mail-Adresse besteht bereits ein Konto.'], 409);
            }
            $adminCount = (int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
            if ($adminCount === 0) {
                $registrationCode = getenv('ADMIN_REGISTRATION_CODE') ?: '';
                if ($registrationCode === '' || !isset($input['registration_code'])
                    || !is_string($input['registration_code']) || !hash_equals($registrationCode, $input['registration_code'])) {
                    $db->rollBack();
                    registration_security_event($db, 'admin_registration_rejected', $ipHash);
                    respond(['error' => $registrationCode === '' ? 'Die Admin-Ersteinrichtung ist noch nicht konfiguriert.' : 'Der Registrierungscode ist ungültig.'], $registrationCode === '' ? 503 : 403);
                }
                $role = 'admin';
                $status = 'pending';
                $canCreate = 1;
            } else {
                if (!registration_enabled($db)) {
                    $db->rollBack();
                    registration_security_event($db, 'registration_disabled', $ipHash);
                    respond(['error' => 'Die Registrierung neuer Nutzer ist derzeit deaktiviert.'], 403);
                }
                $role = 'user';
                $status = 'pending';
                $canCreate = 0;
            }
            $statement = $db->prepare('INSERT INTO users (name, email, password_hash, role, account_status, can_create_properties, privacy_policy_accepted_at, usage_notice_accepted_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)');
            $statement->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT), $role, $status, $canCreate]);
            $registeredId = (int)$db->lastInsertId();
            $verificationToken = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
            $tokenInsert = $db->prepare('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)');
            $tokenInsert->execute([
                $registeredId,
                hash('sha256', $verificationToken),
                (new DateTimeImmutable('+24 hours'))->format('Y-m-d H:i:s'),
            ]);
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
        registration_security_event($db, 'registration_pending_verification', $ipHash);
        if (!send_email_verification($email, $verificationToken, $name)) {
            registration_security_event($db, 'verification_email_failed', $ipHash);
            error_log('Registration verification email could not be sent.');
        }
        respond(['message' => 'Konto erstellt. Bitte bestätige deine E-Mail-Adresse über den zugesendeten Link innerhalb von 24 Stunden.'], 201);
    }

    if ($path === '/login' && $method === 'POST') {
        cleanup_unverified_accounts($db);
        $input = request_data();
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $statement = $db->prepare('SELECT id, name, email, password_hash, role, account_status, email_verified_at, can_create_properties, avatar_key, session_version FROM users WHERE email = ?');
        $statement->execute([$email]);
        $user = $statement->fetch();
        if (!$user || !password_verify((string)($input['password'] ?? ''), $user['password_hash'])) {
            respond(['error' => 'E-Mail-Adresse oder Passwort ist nicht korrekt.'], 401);
        }
        if ($user['email_verified_at'] === null) {
            registration_security_event($db, 'unverified_login_rejected', registration_ip_hash());
            respond(['error' => 'Bitte bestätige zuerst deine E-Mail-Adresse über den zugesendeten Link.'], 403);
        }
        if ($user['account_status'] !== 'active') {
            respond(['error' => $user['account_status'] === 'disabled' ? 'Dieses Konto wurde durch den Administrator deaktiviert.' : 'Dieses Konto wartet noch auf die Freigabe durch den Administrator.'], 403);
        }
        session_regenerate_id(true);
        $sessionVersion = (int)$user['session_version'];
        unset($user['password_hash'], $user['session_version']);
        $user['id'] = (int)$user['id'];
        $user['can_create_properties'] = (bool)$user['can_create_properties'];
        $_SESSION['user'] = $user;
        $_SESSION['user']['session_version'] = $sessionVersion;
        remember_issue($db, $user['id'], $sessionVersion, $appBasePath);
        respond(['user' => $user]);
    }

    if ($path === '/logout' && $method === 'POST') {
        require __DIR__ . '/logout.php';
    }

    if ($path === '/login_callback.php' && $method === 'POST') {
        require __DIR__ . '/login_callback.php';
    }

    if ($path === '/password-reset' && $method === 'POST') {
        $input = request_data();
        if (!is_string($input['captcha_token'] ?? null) || !verify_registration_captcha($input['captcha_token'])) {
            respond(['error' => 'Die Bot-Prüfung ist fehlgeschlagen. Bitte versuche es erneut.'], 422);
        }
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $token = null;
        $account = null;
        $db->beginTransaction();
        try {
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            $statement = $db->prepare('SELECT id, email FROM users WHERE email = ?');
            $statement->execute([$email]);
            $account = $statement->fetch();
            if ($account) {
                $now = new DateTimeImmutable((string)$db->query('SELECT CURRENT_TIMESTAMP')->fetchColumn());
                $recent = $db->prepare('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ? AND created_at >= ?');
                $recent->execute([(int)$account['id'], $now->modify('-15 minutes')->format('Y-m-d H:i:s')]);
                $lastMinute = $db->prepare('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ? AND created_at > ?');
                $lastMinute->execute([(int)$account['id'], $now->modify('-1 minute')->format('Y-m-d H:i:s')]);
                if ((int)$recent->fetchColumn() < 3 && (int)$lastMinute->fetchColumn() === 0) {
                    $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
                    $tokenHash = hash('sha256', $token);
                    $expires = (new DateTimeImmutable('+1 hour'))->format('Y-m-d H:i:s');
                    $insert = $db->prepare('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)');
                    $insert->execute([(int)$account['id'], $tokenHash, $expires]);
                }
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        if ($token !== null && $account) {
            $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
            $from = getenv('APP_MAIL_FROM') ?: '';
            if ($appUrl !== '' && filter_var($from, FILTER_VALIDATE_EMAIL)) {
                $link = $appUrl . '/?reset=' . rawurlencode($token);
                $subject = 'Passwort zurücksetzen – Salz & Kiefer';
                $message = "Hallo,\n\nüber diesen Link kannst du dein Passwort innerhalb einer Stunde zurücksetzen:\n{$link}\n\nFalls du die Anfrage nicht gestellt hast, kannst du diese E-Mail ignorieren.";
                $headers = "From: {$from}\r\nContent-Type: text/plain; charset=UTF-8\r\n";
                if (!@mail((string)$account['email'], $subject, $message, $headers)) {
                    error_log('Password reset email could not be sent.');
                }
            } else {
                error_log('Password reset email configuration is invalid.');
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
            $db->prepare('DELETE FROM push_subscriptions WHERE user_id = ?')->execute([(int)$reset['user_id']]);
            remember_revoke_user($db, (int)$reset['user_id']);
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

    if ($path === '/push/config' && $method === 'GET') {
        $pushConfig = push_configuration();
        respond(['enabled' => $pushConfig !== null, 'public_key' => $pushConfig['public_key'] ?? null]);
    }

    if ($path === '/push/subscription' && $method === 'POST') {
        if (push_configuration() === null) {
            respond(['error' => 'Push-Benachrichtigungen sind nicht konfiguriert.'], 503);
        }
        $tenantId = requested_tenant_id();
        if ($tenantId === null) {
            respond(['error' => 'Mandant nicht ausgewählt.'], 400);
        }
        tenant_access($db, $user, $tenantId);
        $subscription = push_subscription_data(request_data());
        if ($subscription === null) {
            respond(['error' => 'Ungültiges Push-Abonnement.'], 422);
        }
        if (!save_push_subscription($db, $userId, $tenantId, $subscription)) {
            respond(['error' => 'Dieses Push-Abonnement ist bereits einem anderen Konto zugeordnet.'], 409);
        }
        respond(['ok' => true]);
    }

    if ($path === '/push/subscription' && $method === 'DELETE') {
        $input = request_data();
        $endpoint = $input['endpoint'] ?? null;
        if (!is_string($endpoint) || !push_endpoint_is_allowed($endpoint)) {
            respond(['error' => 'Ungültiges Push-Abonnement.'], 422);
        }
        $db->prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?')->execute([$userId, hash('sha256', $endpoint)]);
        respond(['ok' => true]);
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
            $db->prepare('DELETE FROM push_subscriptions WHERE user_id = ?')->execute([$userId]);
            remember_revoke_user($db, $userId);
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
        remember_issue($db, $userId, $newSessionVersion, $appBasePath);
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
        $type = $_GET['type'] ?? 'all';
        if (!in_array($type, ['all', 'transaction', 'document'], true)) respond(['error' => 'Ungültiger Benachrichtigungstyp.'], 422);
        $typeSql = $type === 'all' ? '' : ' AND e.entity_type = ?';
        // created_at is stored in DB-local time (MySQL) / UTC (SQLite); return UTC so the UI does not shift it.
        $createdAt = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql'
            ? 'DATE_SUB(e.created_at, INTERVAL TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), CURRENT_TIMESTAMP) SECOND) AS created_at'
            : 'e.created_at';
        $grouped = [];
        $activeGroupByKey = [];
        $offset = 0;
        // Page through raw events until the first 40 groups can no longer grow:
        // a fixed LIMIT before grouping would truncate counts (Copilot review).
        while (true) {
            $notifications = $db->prepare('SELECT e.id, e.entity_type, e.entity_id, e.action, e.property_id, p.name AS property_name,
                ' . $createdAt . ', e.actor_user_id, u.name AS actor_name, u.avatar_key AS actor_avatar_key, r.read_at
                FROM audit_events e
                JOIN properties p ON p.id = e.property_id
                JOIN users u ON u.id = e.actor_user_id
                LEFT JOIN audit_event_reads r ON r.event_id = e.id AND r.user_id = ?
                WHERE e.tenant_id = ? AND e.actor_user_id <> ? AND r.deleted_at IS NULL' . $typeSql . '
                ORDER BY e.created_at DESC, e.id DESC LIMIT 200 OFFSET ' . $offset);
            $notifications->execute($type === 'all' ? [$userId, $selectedTenantId, $userId] : [$userId, $selectedTenantId, $userId, $type]);
            $rows = $notifications->fetchAll();
            foreach ($rows as $row) {
                $key = implode('|', [$row['actor_user_id'], $row['entity_type'], $row['action'], $row['property_id']]);
                $i = $activeGroupByKey[$key] ?? null;
                if ($i !== null && $grouped[$i]['_last_at'] - strtotime($row['created_at']) <= 600) {
                    $grouped[$i]['count']++;
                    $grouped[$i]['ids'][] = (int)$row['id'];
                    $grouped[$i]['_last_at'] = strtotime($row['created_at']);
                    if ($row['read_at'] === null) $grouped[$i]['read_at'] = null;
                    continue;
                }
                $row['id'] = (int)$row['id']; $row['entity_id'] = (int)$row['entity_id']; $row['property_id'] = (int)$row['property_id'];
                $row['count'] = 1; $row['ids'] = [(int)$row['id']]; $row['_last_at'] = strtotime($row['created_at']);
                $activeGroupByKey[$key] = count($grouped);
                $grouped[] = $row;
            }
            if (count($rows) < 200) break;
            $offset += 200;
            if (count($grouped) >= 40) {
                $tail = min(array_map(static fn(array $g): int => $g['_last_at'], array_slice($grouped, 0, 40)));
                if (strtotime($rows[array_key_last($rows)]['created_at']) < $tail - 600) break;
            }
        }
        $grouped = array_slice($grouped, 0, 40);
        foreach ($grouped as &$row) unset($row['_last_at'], $row['actor_user_id']);
        respond(['notifications' => $grouped]);
    }

    if ($path === '/notifications/preferences' && in_array($method, ['GET', 'PUT'], true)) {
        if ($selectedTenantId === null) respond(['error' => 'Mandant nicht ausgewählt.'], 400);
        if ($method === 'PUT') {
            $input = request_data();
            $prefs = $input['preferences'] ?? null;
            if (!is_array($prefs)) respond(['error' => 'Einstellungen fehlen.'], 422);
            $sqlite = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
            foreach ($prefs as $pref) {
                if (!is_array($pref) || !in_array($pref['entity_type'] ?? '', ['transaction', 'document'], true)
                    || !is_bool($pref['push_enabled'] ?? null) || !is_bool($pref['email_enabled'] ?? null)) {
                    respond(['error' => 'Ungültige Benachrichtigungseinstellung.'], 422);
                }
            }
            foreach ($prefs as $pref) {
                $sql = 'INSERT INTO notification_preferences (user_id, tenant_id, entity_type, push_enabled, email_enabled) VALUES (?, ?, ?, ?, ?)'
                    . ($sqlite ? ' ON CONFLICT(user_id, tenant_id, entity_type) DO UPDATE SET push_enabled = excluded.push_enabled, email_enabled = excluded.email_enabled'
                               : ' ON DUPLICATE KEY UPDATE push_enabled = VALUES(push_enabled), email_enabled = VALUES(email_enabled)');
                $db->prepare($sql)->execute([$userId, $selectedTenantId, $pref['entity_type'], $pref['push_enabled'] ? 1 : 0, $pref['email_enabled'] ? 1 : 0]);
            }
        }
        $stmt = $db->prepare('SELECT entity_type, push_enabled, email_enabled FROM notification_preferences WHERE user_id = ? AND tenant_id = ?');
        $stmt->execute([$userId, $selectedTenantId]);
        $saved = [];
        foreach ($stmt->fetchAll() as $row) $saved[$row['entity_type']] = $row;
        $result = [];
        foreach (['transaction', 'document'] as $entityType) {
            $row = $saved[$entityType] ?? null;
            $result[] = ['entity_type' => $entityType, 'push_enabled' => $row === null || (bool)$row['push_enabled'], 'email_enabled' => $row !== null && (bool)$row['email_enabled']];
        }
        respond(['preferences' => $result]);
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

    if ($path === '/admin/registration-metrics' && $method === 'GET') {
        require_admin($user);
        $cutoff = (new DateTimeImmutable('-24 hours'))->format('Y-m-d H:i:s');
        $metrics = $db->prepare('SELECT event_type, COUNT(*) AS total FROM registration_security_events WHERE created_at >= ? GROUP BY event_type ORDER BY event_type');
        $metrics->execute([$cutoff]);
        $events = [];
        foreach ($metrics->fetchAll() as $row) {
            $events[$row['event_type']] = (int)$row['total'];
        }
        respond(['window_hours' => 24, 'events' => $events]);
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
        $statement = $db->query("SELECT p.id, p.tenant_id, p.name, p.address, p.purchase_price, p.building_price, p.purchase_date, p.afa_start_date, p.living_area, p.description, p.active, p.inventory_price, p.building_share, p.land_share, p.depreciation_rate, CASE WHEN m.role IN ('owner', 'user') THEN 1 ELSE 0 END AS can_edit FROM properties p JOIN tenant_memberships m ON m.tenant_id = p.tenant_id AND m.user_id = {$userId} WHERE p.id IN ({$visiblePropertySql}) ORDER BY p.created_at");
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
        $afaStartDate = $input['afa_start_date'] ?? null;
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
            || ($purchaseDate !== null && $purchaseDate !== '' && !valid_date($purchaseDate))
            || ($afaStartDate !== null && $afaStartDate !== '' && !valid_date($afaStartDate))) {
            respond(['error' => 'Bitte prüfen Sie Name, Adresse, Kaufpreis, Kaufdatum und Übergabedatum (AfA-Beginn).'], 422);
        }
        if (isset($input['building_price']) && $price > 0) {
            $buildingShare = round($buildingPrice / $price * 100, 2);
            $landShare = round(100 - $buildingShare, 2);
        }
        if ($updating) {
            $statement = $db->prepare('UPDATE properties SET name = ?, address = ?, purchase_price = ?, building_price = ?, purchase_date = ?, afa_start_date = ?, living_area = ?, inventory_price = ?, building_share = ?, land_share = ?, depreciation_rate = ? WHERE id = ?');
            $statement->execute([$name, $address, $price, $buildingPrice, $purchaseDate ?: null, $afaStartDate ?: null, $area, $inventoryPrice, $buildingShare, $landShare, $depreciationRate, $propertyId]);
            respond(['id' => $propertyId]);
        }
        $statement = $db->prepare('INSERT INTO properties (user_id, tenant_id, name, address, purchase_price, building_price, purchase_date, afa_start_date, living_area, inventory_price, building_share, land_share, depreciation_rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $statement->execute([$userId, $selectedTenantId, $name, $address, $price, $buildingPrice, $purchaseDate ?: null, $afaStartDate ?: null, $area, $inventoryPrice, $buildingShare, $landShare, $depreciationRate]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    $queryInt = static fn(string $name) => filter_input(INPUT_GET, $name, FILTER_VALIDATE_INT);
    $readBody = request_data(...);
    handle_transaction_list_routes($path, $method, $db, $user, $visiblePropertySql, $_GET, $queryInt);

    handle_recurring_expense_routes($path, $method, $db, $user, $userId, $visiblePropertySql, $queryInt, $readBody);

    handle_transaction_write_routes($path, $method, $db, $user, $userId, $readBody);

    handle_loan_routes($path, $method, $db, $user, $userId, $visiblePropertySql, $queryInt, $readBody);

    if ($path === '/bookings' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT b.id, b.property_id, p.name AS property_name, b.booking_number, b.guest_name, b.platform, b.arrival, b.departure, b.amount, b.fees, b.payout, b.status FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.property_id IN ({$visiblePropertySql})";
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

    if (preg_match('#^/bookings/(\d+)$#', $path, $bookingMatches) === 1 && $method === 'PUT') {
        $bookingId = (int)$bookingMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM bookings WHERE id = ?');
        $lookup->execute([$bookingId]);
        $currentPropertyId = $lookup->fetchColumn();
        if ($currentPropertyId === false) {
            respond(['error' => 'Buchung nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$currentPropertyId, 'edit');
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $number = trim((string)($input['booking_number'] ?? ''));
        $arrival = $input['arrival'] ?? '';
        $departure = $input['departure'] ?? '';
        $platform = trim((string)($input['platform'] ?? ''));
        $guest = trim((string)($input['guest_name'] ?? ''));
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $fees = filter_var($input['fees'] ?? 0, FILTER_VALIDATE_FLOAT);
        $payout = filter_var($input['payout'] ?? 0, FILTER_VALIDATE_FLOAT);
        $status = $input['status'] ?? 'active';
        if (!in_array($status, ['active', 'cancelled'], true)) {
            respond(['error' => 'Ungültiger Buchungsstatus.'], 422);
        }
        if (!$propertyId || $number === '' || mb_strlen($number) > 160 || !valid_date($arrival) || !valid_date($departure)
            || $departure <= $arrival || mb_strlen($platform) > 80 || mb_strlen($guest) > 160
            || $amount === false || $amount < 0 || $fees === false || $fees < 0 || $payout === false || $payout < 0) {
            respond(['error' => 'Bitte prüfen Sie die Buchungsdaten.'], 422);
        }
        if ((int)$propertyId !== (int)$currentPropertyId) {
            require_property_access($db, $user, (int)$propertyId, 'edit');
        }
        // Wie beim Import: Property-Zeile sperren (MySQL FOR UPDATE, SQLite
        // BEGIN IMMEDIATE), damit Überschneidungsprüfung und Update atomar sind.
        $sqliteImmediate = getenv('DB_DRIVER') === 'sqlite';
        if ($sqliteImmediate) {
            $db->exec('BEGIN IMMEDIATE');
        } else {
            $db->beginTransaction();
        }
        try {
            $lockIds = array_values(array_unique([(int)$currentPropertyId, (int)$propertyId]));
            sort($lockIds);
            foreach ($lockIds as $lockId) {
                $lock = $db->prepare('SELECT id FROM properties WHERE id = ?' . ($sqliteImmediate ? '' : ' FOR UPDATE'));
                $lock->execute([$lockId]);
                if (!$lock->fetchColumn()) {
                    throw new DomainException('Ferienwohnung nicht gefunden.', 404);
                }
            }
            $current = $db->prepare('SELECT property_id FROM bookings WHERE id = ?' . ($sqliteImmediate ? '' : ' FOR UPDATE'));
            $current->execute([$bookingId]);
            $lockedPropertyId = $current->fetchColumn();
            if ($lockedPropertyId === false) {
                throw new DomainException('Buchung nicht gefunden.', 404);
            }
            if ((int)$lockedPropertyId !== (int)$currentPropertyId) {
                throw new DomainException('Die Buchung wurde zwischenzeitlich geändert. Bitte erneut laden.', 409);
            }
            $exists = $db->prepare('SELECT id FROM bookings WHERE property_id = ? AND booking_number = ? AND id <> ?');
            $exists->execute([$propertyId, $number, $bookingId]);
            if ($exists->fetchColumn()) {
                throw new DomainException('Diese Buchungsnummer ist für diese Ferienwohnung bereits vorhanden.', 409);
            }
            if ($status === 'active') {
                $block = $db->prepare('SELECT id FROM calendar_blocks WHERE property_id = ? AND start_date < ? AND end_date > ? LIMIT 1');
                $block->execute([$propertyId, $departure, $arrival]);
                if ($block->fetchColumn()) {
                    throw new DomainException('Der Zeitraum überschneidet sich mit einer Kalendersperrung.', 409);
                }
            }
            // Halboffenes Intervall [Anreise, Abreise) wie beim Import; die
            // eigene Buchung wird ausgeschlossen, sonst wäre sie uneditierbar.
            $overlap = $db->prepare('SELECT booking_number, arrival, departure FROM bookings WHERE property_id = ? AND id <> ? AND status = \'active\' AND arrival < ? AND departure > ? ORDER BY arrival LIMIT 1');
            $overlap->execute([$propertyId, $bookingId, $departure, $arrival]);
            $conflict = $status === 'active' ? $overlap->fetch() : false;
            if ($conflict) {
                $formatDate = static fn(string $date): string => (new DateTimeImmutable($date))->format('d.m.Y');
                throw new DomainException(sprintf(
                    'Der Zeitraum überschneidet sich mit der bestehenden Buchung „%s“ (%s bis %s) für diese Ferienwohnung.',
                    $conflict['booking_number'],
                    $formatDate($conflict['arrival']),
                    $formatDate($conflict['departure'])
                ), 409);
            }
            $update = $db->prepare('UPDATE bookings SET property_id = ?, booking_number = ?, guest_name = ?, platform = ?, arrival = ?, departure = ?, amount = ?, fees = ?, payout = ?, status = ? WHERE id = ?');
            $update->execute([$propertyId, $number, $guest, $platform, $arrival, $departure, $amount, $fees, $payout, $status, $bookingId]);
            $saved = $db->prepare('SELECT b.id, b.property_id, p.name AS property_name, b.booking_number, b.guest_name, b.platform, b.arrival, b.departure, b.amount, b.fees, b.payout, b.status FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = ?');
            $saved->execute([$bookingId]);
            $booking = $saved->fetch();
            if ($sqliteImmediate) {
                $db->exec('COMMIT');
            } else {
                $db->commit();
            }
        } catch (Throwable $error) {
            if ($sqliteImmediate) {
                $db->exec('ROLLBACK');
            } elseif ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['ok' => true, 'booking' => $booking]);
    }

    if ($path === '/bookings/import' && $method === 'POST') {
        $input = request_data();
        $rows = $input['bookings'] ?? null;
        if (!is_array($rows) || count($rows) < 1 || count($rows) > 5000) {
            respond(['error' => 'Der Import muss zwischen 1 und 5000 Buchungen enthalten.'], 422);
        }
        // Erst alle Zeilen validieren und Wohnungen autorisieren, bevor Locks
        // genommen werden: Sonst könnte ein Nutzer ohne Schreibrecht fremde
        // Property-Zeilen sperren und legitime Schreibzugriffe blockieren.
        $authorizedPropertyIds = [];
        foreach ($rows as $booking) {
            if (!is_array($booking)) {
                respond(['error' => 'Ungültige Buchungszeile.'], 422);
            }
            $candidateId = filter_var($booking['property_id'] ?? null, FILTER_VALIDATE_INT);
            $candidateNumber = trim((string)($booking['booking_number'] ?? ''));
            $candidateArrival = $booking['arrival'] ?? '';
            $candidateDeparture = $booking['departure'] ?? '';
            $candidateAmount = filter_var($booking['amount'] ?? 0, FILTER_VALIDATE_FLOAT);
            $candidateFees = filter_var($booking['fees'] ?? 0, FILTER_VALIDATE_FLOAT);
            $candidatePayout = filter_var($booking['payout'] ?? 0, FILTER_VALIDATE_FLOAT);
            $candidateStatus = $booking['status'] ?? 'active';
            if (!$candidateId || $candidateNumber === '' || mb_strlen($candidateNumber) > 160
                || !valid_date($candidateArrival) || !valid_date($candidateDeparture) || $candidateDeparture <= $candidateArrival
                || mb_strlen(trim((string)($booking['platform'] ?? ''))) > 80
                || mb_strlen(trim((string)($booking['guest_name'] ?? ''))) > 160
                || $candidateAmount === false || $candidateAmount < 0 || $candidateFees === false || $candidateFees < 0
                || $candidatePayout === false || $candidatePayout < 0 || !in_array($candidateStatus, ['active', 'cancelled'], true)) {
                respond(['error' => 'Eine Buchungszeile enthält ungültige Werte.'], 422);
            }
            $authorizedPropertyIds[(int)$candidateId] = true;
        }
        foreach (array_keys($authorizedPropertyIds) as $authorizedPropertyId) {
            require_property_access($db, $user, $authorizedPropertyId, 'edit');
        }
        // SQLite kennt kein SELECT ... FOR UPDATE: BEGIN IMMEDIATE serialisiert
        // parallele Importe, damit die Überschneidungsprüfung konsistent bleibt.
        $sqliteImmediate = getenv('DB_DRIVER') === 'sqlite';
        if ($sqliteImmediate) {
            $db->exec('BEGIN IMMEDIATE');
        } else {
            $db->beginTransaction();
        }
        $inserted = 0;
        $duplicates = 0;
        try {
            // Alle betroffenen Wohnungen vorab in sortierter Reihenfolge sperren
            // (wie beim Buchungs-Edit), damit parallele Mehr-Wohnungs-Schreibzugriffe
            // keine Deadlocks durch unterschiedliche Lock-Reihenfolge erzeugen.
            $importPropertyIds = array_keys($authorizedPropertyIds);
            sort($importPropertyIds);
            foreach ($importPropertyIds as $importPropertyId) {
                $preLock = $db->prepare('SELECT id FROM properties WHERE id = ?' . ($sqliteImmediate ? '' : ' FOR UPDATE'));
                $preLock->execute([$importPropertyId]);
                $preLock->fetchColumn();
            }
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
                $bookingStatus = $booking['status'] ?? 'active';
                if (!$propertyId || $number === '' || mb_strlen($number) > 160 || !valid_date($arrival) || !valid_date($departure)
                    || $departure <= $arrival || mb_strlen($platform) > 80 || mb_strlen($guest) > 160
                    || $amount === false || $amount < 0 || $fees === false || $fees < 0 || $payout === false || $payout < 0
                    || !in_array($bookingStatus, ['active', 'cancelled'], true)) {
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
                if ($bookingStatus === 'active' && $block->fetchColumn()) {
                    throw new DomainException('Eine Buchung im Import überschneidet sich mit einer Kalendersperrung.', 409);
                }
                // Halboffenes Intervall [Anreise, Abreise): Abreise = nächste Anreise ist kein Konflikt.
                // Die Property-Zeile ist oben gesperrt, daher ist die Prüfung auch gegen
                // gleichzeitig importierte Buchungen derselben Wohnung konsistent; Zeilen
                // desselben Imports sind durch die laufende Transaktion bereits sichtbar.
                $overlap = $db->prepare('SELECT booking_number, arrival, departure FROM bookings WHERE property_id = ? AND status = \'active\' AND arrival < ? AND departure > ? ORDER BY arrival LIMIT 1');
                $overlap->execute([$propertyId, $departure, $arrival]);
                $conflict = $bookingStatus === 'active' ? $overlap->fetch() : false;
                if ($conflict) {
                    $formatDate = static fn(string $date): string => (new DateTimeImmutable($date))->format('d.m.Y');
                    throw new DomainException(sprintf(
                        'Die Buchung überschneidet sich mit der bestehenden Buchung „%s“ (%s bis %s) für diese Ferienwohnung.',
                        $conflict['booking_number'],
                        $formatDate($conflict['arrival']),
                        $formatDate($conflict['departure'])
                    ), 409);
                }
                $insert = $db->prepare('INSERT INTO bookings (user_id, property_id, booking_number, guest_name, platform, arrival, departure, amount, fees, payout, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
                $insert->execute([$userId, $propertyId, $number, $guest, $platform, $arrival, $departure, $amount, $fees, $payout, $bookingStatus]);
                $inserted++;
            }
            if ($sqliteImmediate) {
                $db->exec('COMMIT');
            } else {
                $db->commit();
            }
        } catch (Throwable $error) {
            if ($sqliteImmediate) {
                $db->exec('ROLLBACK');
            } else {
                $db->rollBack();
            }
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
        $statement = $db->prepare('SELECT id, booking_number, guest_name, platform, arrival, departure, amount, payout, status FROM bookings WHERE property_id = ? AND status = \'active\' AND arrival < ? AND departure > ? ORDER BY arrival');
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
        // Gleiches Lock-Protokoll wie Buchungs-Import/-Edit: SQLite BEGIN
        // IMMEDIATE, sonst Property-Zeile FOR UPDATE, damit Prüfung und
        // Insert gegen parallele Buchungsänderungen atomar sind.
        $sqliteImmediate = getenv('DB_DRIVER') === 'sqlite';
        if ($sqliteImmediate) {
            $db->exec('BEGIN IMMEDIATE');
        } else {
            $db->beginTransaction();
        }
        try {
            $lock = $db->prepare('SELECT id FROM properties WHERE id = ?' . ($sqliteImmediate ? '' : ' FOR UPDATE'));
            $lock->execute([$propertyId]);
            if (!$lock->fetch()) {
                throw new DomainException('Ferienwohnung nicht gefunden.', 404);
            }
            require_property_access($db, $user, (int)$propertyId, 'edit');
            $bookingConflict = $db->prepare('SELECT id FROM bookings WHERE property_id = ? AND status = \'active\' AND arrival < ? AND departure > ? LIMIT 1');
            $bookingConflict->execute([$propertyId, $endDate, $startDate]);
            $blockConflict = $db->prepare('SELECT id FROM calendar_blocks WHERE property_id = ? AND start_date < ? AND end_date > ? LIMIT 1');
            $blockConflict->execute([$propertyId, $endDate, $startDate]);
            if ($bookingConflict->fetchColumn() || $blockConflict->fetchColumn()) {
                throw new DomainException('Der Zeitraum überschneidet sich mit einer Buchung oder bestehenden Sperrung.', 409);
            }
            $insert = $db->prepare('INSERT INTO calendar_blocks (user_id, property_id, start_date, end_date, description, usage_type) VALUES (?, ?, ?, ?, ?, ?)');
            $insert->execute([$userId, $propertyId, $startDate, $endDate, $description, $usageType]);
            $id = (int)$db->lastInsertId();
            if ($sqliteImmediate) {
                $db->exec('COMMIT');
            } else {
                $db->commit();
            }
        } catch (Throwable $error) {
            if ($sqliteImmediate) {
                $db->exec('ROLLBACK');
            } elseif ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['id' => $id], 201);
    }

    handle_document_routes($path, $method, $db, $user, $userId, $visiblePropertySql, $queryInt, $_POST, $_FILES, $_SERVER);

    handle_tax_routes($path, $method, $db, $user, $userId, $visiblePropertySql, $selectedTenantId, $_GET, $readBody);

    handle_analytics_forecast_routes($path, $method, $db, $user, $visiblePropertySql, $_GET, $queryInt);

    handle_tax_csv_route($path, $method, $db, $user, $visiblePropertySql, $queryInt);

    handle_dashboard_export_routes($path, $method, $db, $user, $visiblePropertySql, $queryInt);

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
