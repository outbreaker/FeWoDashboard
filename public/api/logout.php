<?php
declare(strict_types=1);

/*
 * Logout des aktuellen Geräts. Wird von index.php für POST /api/logout eingebunden.
 * Entfernt das Push-Abo dieses Geräts, den Remember-Me-Datenbankeintrag, das
 * Remember-Me-Cookie sowie die PHP-Session inklusive Session-Cookie.
 */

$sessionUserId = filter_var($_SESSION['user']['id'] ?? null, FILTER_VALIDATE_INT);
$input = request_data();
$pushEndpoint = $input['push_endpoint'] ?? null;
if ($sessionUserId !== false && $sessionUserId > 0 && is_string($pushEndpoint)
    && $pushEndpoint !== '' && strlen($pushEndpoint) <= 2048) {
    $db->prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?')
        ->execute([$sessionUserId, hash('sha256', $pushEndpoint)]);
}

remember_forget($db, $appBasePath);

$_SESSION = [];
$sessionCookie = session_get_cookie_params();
setcookie(session_name(), '', [
    'expires' => time() - 3600,
    'path' => $sessionCookie['path'],
    'domain' => $sessionCookie['domain'],
    'secure' => $sessionCookie['secure'],
    'httponly' => $sessionCookie['httponly'],
    'samesite' => $sessionCookie['samesite'],
]);
session_destroy();
respond(['ok' => true]);
