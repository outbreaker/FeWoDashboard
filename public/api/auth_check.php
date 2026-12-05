<?php
declare(strict_types=1);

/*
 * Auth-Middleware für dauerhafte Anmeldungen (Remember-Me).
 *
 * PHP-Sessions allein reichen auf Shared-Hostern und in installierten PWAs nicht aus:
 * Session-Dateien werden per Garbage Collection gelöscht, iOS beendet die Web-App im
 * Hintergrund. Deshalb erhält jedes angemeldete Gerät zusätzlich ein zufälliges Token
 * in einem HttpOnly-Cookie. In der Datenbank (Tabelle user_tokens) liegt nur dessen
 * SHA-256-Hash. Fehlt die Session, wird sie anhand dieses Tokens wiederhergestellt.
 */

const REMEMBER_LIFETIME = 60 * 60 * 24 * 90;
const REMEMBER_RENEW_AFTER = 60 * 60 * 24;

/** Cookie-Name je App-Pfad, damit PR-Vorschauen (/pr-<nr>/) und Produktion sich nicht überschreiben. */
function remember_cookie_name(string $basePath): string
{
    return 'fewodashboard_remember' . ($basePath === '' ? '' : '_' . substr(hash('sha256', $basePath), 0, 12));
}

function remember_cookie_secure(): bool
{
    return getenv('APP_ENV') === 'production' || (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
}

/** Setzt das Cookie mit den für iOS Safari/ITP nötigen Parametern (serverseitig, HttpOnly, Secure, Lax). */
function remember_set_cookie(string $basePath, string $token, int $expires): void
{
    setcookie(remember_cookie_name($basePath), $token, [
        'expires' => $expires,
        'path' => $basePath === '' ? '/' : $basePath . '/',
        'secure' => remember_cookie_secure(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function remember_clear_cookie(string $basePath): void
{
    remember_set_cookie($basePath, '', time() - 3600);
    unset($_COOKIE[remember_cookie_name($basePath)]);
}

/** Liefert das Klartext-Token aus dem Cookie, falls es formal gültig ist (64 Hex-Zeichen). */
function remember_cookie_token(string $basePath): ?string
{
    $token = $_COOKIE[remember_cookie_name($basePath)] ?? null;
    return is_string($token) && preg_match('/^[a-f0-9]{64}$/', $token) === 1 ? $token : null;
}

/** Erzeugt beim Login ein neues Token, speichert dessen Hash und sendet das Klartext-Token als Cookie. */
function remember_issue(PDO $db, int $userId, int $sessionVersion, string $basePath): void
{
    $previous = remember_cookie_token($basePath);
    if ($previous !== null) {
        $db->prepare('DELETE FROM user_tokens WHERE token_hash = ?')->execute([hash('sha256', $previous)]);
    }
    $now = new DateTimeImmutable();
    $db->prepare('DELETE FROM user_tokens WHERE user_id = ? AND expires_at <= ?')
        ->execute([$userId, $now->format('Y-m-d H:i:s')]);
    $token = bin2hex(random_bytes(32));
    $expires = $now->getTimestamp() + REMEMBER_LIFETIME;
    $db->prepare('INSERT INTO user_tokens (user_id, token_hash, session_version, expires_at) VALUES (?, ?, ?, ?)')
        ->execute([$userId, hash('sha256', $token), $sessionVersion, date('Y-m-d H:i:s', $expires)]);
    remember_set_cookie($basePath, $token, $expires);
    $_COOKIE[remember_cookie_name($basePath)] = $token;
}

/** Löscht das Token dieses Geräts aus Datenbank und Browser (Logout). */
function remember_forget(PDO $db, string $basePath): void
{
    $token = remember_cookie_token($basePath);
    if ($token !== null) {
        $db->prepare('DELETE FROM user_tokens WHERE token_hash = ?')->execute([hash('sha256', $token)]);
    }
    if (isset($_COOKIE[remember_cookie_name($basePath)])) {
        remember_clear_cookie($basePath);
    }
}

/**
 * Prüft das Cookie gegen die Datenbank. Gültig ist ein Token nur, wenn es nicht abgelaufen ist,
 * das Konto aktiv ist und die Session-Version noch passt (Passwortänderung/-reset widerruft es).
 * Verlängert das Token gleitend auf 90 Tage, höchstens einmal pro Tag (ohne Rotation, damit
 * parallele Requests nach dem Aufwachen der PWA nicht gegenseitig ihre Tokens entwerten).
 */
function remember_lookup(PDO $db, string $basePath): ?array
{
    $token = remember_cookie_token($basePath);
    if ($token === null) {
        if (isset($_COOKIE[remember_cookie_name($basePath)])) remember_clear_cookie($basePath);
        return null;
    }
    $now = new DateTimeImmutable();
    $lookup = $db->prepare('SELECT t.id AS token_id, t.token_hash, t.session_version AS token_version, t.expires_at, u.id, u.name, u.email, u.role, u.account_status, u.can_create_properties, u.avatar_key, u.session_version FROM user_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.expires_at > ?');
    $lookup->execute([hash('sha256', $token), $now->format('Y-m-d H:i:s')]);
    $row = $lookup->fetch();
    if (!$row || !hash_equals((string)$row['token_hash'], hash('sha256', $token))
        || $row['account_status'] !== 'active' || (int)$row['token_version'] !== (int)$row['session_version']) {
        if ($row) $db->prepare('DELETE FROM user_tokens WHERE id = ?')->execute([(int)$row['token_id']]);
        remember_clear_cookie($basePath);
        return null;
    }
    $expiresAt = strtotime((string)$row['expires_at']);
    if ($expiresAt === false || $expiresAt - $now->getTimestamp() < REMEMBER_LIFETIME - REMEMBER_RENEW_AFTER) {
        $expires = $now->getTimestamp() + REMEMBER_LIFETIME;
        $db->prepare('UPDATE user_tokens SET expires_at = ? WHERE id = ?')
            ->execute([date('Y-m-d H:i:s', $expires), (int)$row['token_id']]);
        remember_set_cookie($basePath, $token, $expires);
    }
    return [
        'id' => (int)$row['id'], 'name' => $row['name'], 'email' => $row['email'], 'role' => $row['role'],
        'account_status' => $row['account_status'], 'can_create_properties' => (bool)$row['can_create_properties'],
        'avatar_key' => $row['avatar_key'], 'session_version' => (int)$row['session_version'],
    ];
}

/**
 * Einstieg der Middleware: 1. aktive $_SESSION nutzen, 2. sonst Remember-Me-Cookie prüfen und die
 * Session wiederherstellen. Bei bestehender Session wird das Cookie des Geräts nur gleitend verlängert.
 */
function auth_check(string $basePath): void
{
    $hasCookie = isset($_COOKIE[remember_cookie_name($basePath)]);
    if (!$hasCookie) return;
    try {
        $db = database();
        $sessionUser = $_SESSION['user'] ?? null;
        $remembered = remember_lookup($db, $basePath);
        if (is_array($sessionUser)) return;
        if ($remembered === null) return;
        session_regenerate_id(true);
        unset($_SESSION['csrf']);
        $_SESSION['user'] = $remembered;
    } catch (Throwable $error) {
        error_log('Remember-me check failed: ' . $error->getMessage());
    }
}

/** Widerruft alle Remember-Me-Tokens eines Kontos (z. B. nach Passwortänderung oder -reset). */
function remember_revoke_user(PDO $db, int $userId): void
{
    $db->prepare('DELETE FROM user_tokens WHERE user_id = ?')->execute([$userId]);
}
