<?php
declare(strict_types=1);

function registration_ip_hash(): string
{
    $ip = filter_var($_SERVER['REMOTE_ADDR'] ?? '', FILTER_VALIDATE_IP);
    return hash('sha256', is_string($ip) ? $ip : 'unknown');
}

function registration_security_event(PDO $db, string $event, ?string $ipHash = null): void
{
    $insert = $db->prepare('INSERT INTO registration_security_events (event_type, ip_hash) VALUES (?, ?)');
    $insert->execute([$event, $ipHash]);
}

function registration_attempt_allowed(PDO $db, string $ipHash): bool
{
    $db->beginTransaction();
    try {
        $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
        $cutoff = (new DateTimeImmutable('-15 minutes'))->format('Y-m-d H:i:s');
        $count = $db->prepare("SELECT COUNT(*) FROM registration_security_events WHERE event_type = 'registration_attempt' AND ip_hash = ? AND created_at >= ?");
        $count->execute([$ipHash, $cutoff]);
        $allowed = (int)$count->fetchColumn() < 5;
        registration_security_event($db, 'registration_attempt', $ipHash);
        if (!$allowed) {
            registration_security_event($db, 'registration_rate_limited', $ipHash);
        }
        $db->commit();
        return $allowed;
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function verify_registration_captcha(string $token, ?callable $transport = null): bool
{
    $secret = getenv('TURNSTILE_SECRET_KEY') ?: '';
    if ($secret === '' || $token === '' || strlen($token) > 2048) {
        return false;
    }
    if ($transport !== null) {
        $result = $transport($secret, $token, $_SERVER['REMOTE_ADDR'] ?? '');
    } else {
        $context = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/x-www-form-urlencoded\r\nAccept: application/json\r\n",
                'content' => http_build_query([
                    'secret' => $secret,
                    'response' => $token,
                    'remoteip' => $_SERVER['REMOTE_ADDR'] ?? '',
                ]),
                'timeout' => 5,
                'ignore_errors' => true,
            ],
            'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
        ]);
        $body = @file_get_contents('https://challenges.cloudflare.com/turnstile/v0/siteverify', false, $context);
        $statusOk = !isset($http_response_header[0]) || preg_match('/\s200\s/', $http_response_header[0]) === 1;
        $result = is_string($body) && $statusOk ? json_decode($body, true) : null;
    }
    return is_array($result) && ($result['success'] ?? false) === true;
}

function password_breach_count(string $password, ?callable $rangeRequest = null): ?int
{
    $hash = strtoupper(sha1($password));
    $prefix = substr($hash, 0, 5);
    if ($rangeRequest !== null) {
        $body = $rangeRequest($prefix);
    } else {
        $context = stream_context_create([
            'http' => [
                'method' => 'GET',
                'header' => "Add-Padding: true\r\nUser-Agent: FeWoDashboard-password-check\r\n",
                'timeout' => 5,
                'ignore_errors' => true,
            ],
            'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
        ]);
        $body = @file_get_contents('https://api.pwnedpasswords.com/range/' . $prefix, false, $context);
        $statusOk = !isset($http_response_header[0]) || preg_match('/\s200\s/', $http_response_header[0]) === 1;
        if (!$statusOk) {
            return null;
        }
    }
    if (!is_string($body) || trim($body) === '') {
        return null;
    }
    $count = 0;
    foreach (preg_split('/\r?\n/', $body) ?: [] as $line) {
        $line = trim($line);
        if ($line === '') {
            continue;
        }
        if (preg_match('/^([A-F0-9]{35}):([0-9]+)$/i', $line, $matches) !== 1) {
            return null;
        }
        if (hash_equals(substr($hash, 5), strtoupper($matches[1]))) {
            $count = (int)$matches[2];
        }
    }
    return $count;
}

function verification_email_greeting(string $name): string
{
    $safeName = preg_replace('/\p{Cc}+/u', ' ', trim($name));
    $safeName = is_string($safeName) ? trim($safeName) : '';
    return $safeName === '' ? 'Hallo,' : 'Hallo ' . $safeName . ',';
}

function send_email_verification(string $email, string $token, string $name): bool
{
    $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
    $from = getenv('APP_MAIL_FROM') ?: '';
    $parsedAppUrl = parse_url($appUrl);
    if ($appUrl === '' || !filter_var($appUrl, FILTER_VALIDATE_URL)
        || !is_array($parsedAppUrl) || !in_array($parsedAppUrl['scheme'] ?? '', ['https', 'http'], true)
        || !filter_var($from, FILTER_VALIDATE_EMAIL)) {
        return false;
    }
    $link = $appUrl . '/api/email-verification/confirm?token=' . rawurlencode($token);
    $subject = 'E-Mail-Adresse bestätigen – Salz & Kiefer';
    $message = sprintf("%s\n\nbitte bestätige deine E-Mail-Adresse innerhalb von 24 Stunden über diesen Link:\n%s\n\nFalls du kein Konto erstellt hast, kannst du diese E-Mail ignorieren.", verification_email_greeting($name), $link);
    $headers = "From: {$from}\r\nContent-Type: text/plain; charset=UTF-8\r\n";
    return @mail($email, $subject, $message, $headers);
}

function cleanup_unverified_accounts(PDO $db): int
{
    $cutoff = (new DateTimeImmutable('-7 days'))->format('Y-m-d H:i:s');
    $delete = $db->prepare('DELETE FROM users WHERE email_verified_at IS NULL AND created_at < ?');
    $delete->execute([$cutoff]);
    $deleted = $delete->rowCount();
    if ($deleted > 0) {
        registration_security_event($db, 'unverified_accounts_deleted');
    }
    return $deleted;
}
