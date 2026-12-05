<?php
declare(strict_types=1);

/*
 * Callback für Google Identity Services (GIS) im Redirect-Modus.
 *
 * Google sendet nach Klick auf den Button bzw. nach One Tap ein POST-Formular an
 * APP_URL/api/login_callback.php mit:
 *   - credential:    Google-ID-Token (JWT)
 *   - g_csrf_token:  Double-Submit-CSRF-Wert, identisch mit dem gleichnamigen Cookie
 *
 * Wird von index.php eingebunden; Session, $db und $appBasePath sind bereits vorhanden.
 */

/** Prüft das ID-Token über Googles tokeninfo-Endpunkt (keine zusätzliche Composer-Abhängigkeit nötig). */
function google_verify_id_token(string $credential, string $clientId): ?array
{
    if ($credential === '' || strlen($credential) > 4096 || preg_match('/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/', $credential) !== 1) {
        return null;
    }
    $context = stream_context_create(['http' => ['method' => 'GET', 'ignore_errors' => true, 'timeout' => 10]]);
    $response = @file_get_contents('https://oauth2.googleapis.com/tokeninfo?id_token=' . rawurlencode($credential), false, $context, 0, 65536);
    // Bei ungültigen Tokens liefert Google einen Fehler ohne aud/iss; die lokale Prüfung unten weist ihn ab.
    $claims = is_string($response) ? json_decode($response, true) : null;
    if (!is_array($claims)) return null;
    // Empfänger, Aussteller und Ablauf werden zusätzlich lokal geprüft.
    if (!hash_equals($clientId, (string)($claims['aud'] ?? ''))
        || !in_array($claims['iss'] ?? '', ['accounts.google.com', 'https://accounts.google.com'], true)
        || (int)($claims['exp'] ?? 0) <= time()
        || !is_string($claims['sub'] ?? null) || !is_string($claims['email'] ?? null)) {
        return null;
    }
    return [
        'sub' => $claims['sub'],
        'email' => $claims['email'],
        'email_verified' => ($claims['email_verified'] ?? null) === true || ($claims['email_verified'] ?? null) === 'true',
        'name' => is_string($claims['name'] ?? null) ? $claims['name'] : '',
    ];
}

$appUrl = rtrim(getenv('APP_URL') ?: '', '/');
$clientId = getenv('GOOGLE_CLIENT_ID') ?: '';
$fail = static function (string $reason) use ($appUrl): never {
    header('Cache-Control: no-store');
    header('Location: ' . $appUrl . '/?oauth=failed&reason=' . rawurlencode($reason), true, 303);
    exit;
};
if ($appUrl === '' || $clientId === '') {
    respond(['error' => 'Dieser Anmeldedienst ist nicht konfiguriert.'], 404);
}

// 1. CSRF-Schutz von Google: Cookie und POST-Feld g_csrf_token müssen übereinstimmen.
$csrfCookie = $_COOKIE['g_csrf_token'] ?? '';
$csrfBody = $_POST['g_csrf_token'] ?? '';
if (!is_string($csrfCookie) || !is_string($csrfBody) || $csrfCookie === '' || !hash_equals($csrfCookie, $csrfBody)) {
    $fail('session_invalid');
}

// 2. ID-Token prüfen und Profil (sub, email, name) auslesen.
$credential = $_POST['credential'] ?? '';
$profile = is_string($credential) ? google_verify_id_token($credential, $clientId) : null;
if ($profile === null) {
    $fail('profile_invalid');
}

// 3. Nutzer anhand Google-ID (oauth_accounts) bzw. bestätigter E-Mail finden und verknüpfen.
//    Neue Konten entstehen weiterhin nur über die Registrierung (Bot-Schutz + Einwilligungen).
try {
    $googleUser = google_login_user($db, $profile);
} catch (DomainException $error) {
    $fail($error->getMessage());
}

// 4. Session neu aufbauen und dauerhaftes Remember-Me-Token für dieses Gerät ausstellen.
session_regenerate_id(true);
unset($_SESSION['csrf']);
$sessionVersion = (int)$googleUser['session_version'];
$_SESSION['user'] = $googleUser;
$_SESSION['user']['session_version'] = $sessionVersion;
remember_issue($db, (int)$googleUser['id'], $sessionVersion, $appBasePath);

header('Cache-Control: no-store');
header('Location: ' . $appUrl . '/', true, 303);
exit;
