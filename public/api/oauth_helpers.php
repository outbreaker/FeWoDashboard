<?php
declare(strict_types=1);

function login_email_in_use(PDO $db, string $email, int $exceptUserId = 0): bool
{
    $lookup = $db->prepare('SELECT id FROM users WHERE email = ? AND id <> ? UNION SELECT user_id FROM google_login_emails WHERE email = ? AND user_id <> ?');
    $lookup->execute([$email, $exceptUserId, $email, $exceptUserId]);
    return $lookup->fetchColumn() !== false;
}

function registration_enabled(PDO $db): bool
{
    $setting = $db->query("SELECT setting_value FROM app_settings WHERE setting_key = 'registration_enabled'")->fetchColumn();
    return $setting === false || $setting === '1';
}

function google_login_email(PDO $db, int $userId): string
{
    $lookup = $db->prepare('SELECT email FROM google_login_emails WHERE user_id = ?');
    $lookup->execute([$userId]);
    $email = $lookup->fetchColumn();
    return $email === false ? '' : (string)$email;
}

function save_google_login_email(PDO $db, int $userId, string $email, string $password): string
{
    $email = strtolower(trim($email));
    if ($email !== '' && (strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL))) {
        throw new DomainException('Bitte eine gültige Google-E-Mail-Adresse eingeben.', 422);
    }
    $db->beginTransaction();
    try {
        // Serialize address reservations with both password and Google registrations.
        $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
        $lookup = $db->prepare('SELECT email, password_hash, account_status FROM users WHERE id = ?');
        $lookup->execute([$userId]);
        $user = $lookup->fetch();
        if (!$user || $user['account_status'] !== 'active' || !password_verify($password, $user['password_hash'])) {
            throw new DomainException('Bitte dein aktuelles Dashboard-Passwort bestätigen.', 403);
        }
        if ($email !== '' && $email === strtolower($user['email'])) {
            throw new DomainException('Deine Hauptadresse kann bereits für die Google-Anmeldung verwendet werden.', 422);
        }
        if ($email !== '' && login_email_in_use($db, $email, $userId)) {
            throw new DomainException('Diese Adresse ist bereits einem anderen Konto zugeordnet.', 409);
        }
        if (google_login_email($db, $userId) !== $email) {
            $db->prepare('DELETE FROM google_login_emails WHERE user_id = ?')->execute([$userId]);
            if ($email !== '') {
                $db->prepare('INSERT INTO google_login_emails (user_id, email) VALUES (?, ?)')->execute([$userId, $email]);
            }
            // Revoke old subject links so a removed address cannot continue logging in.
            $db->prepare("DELETE FROM oauth_accounts WHERE user_id = ? AND provider = 'google'")->execute([$userId]);
        }
        $db->commit();
        return $email;
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function google_login_user(PDO $db, array $profile, bool $legalAcknowledged = false, bool $allowRegistration = false): array
{
    if (!isset($profile['sub'], $profile['email']) || !is_string($profile['sub']) || $profile['sub'] === ''
        || strlen($profile['sub']) > 255 || !is_string($profile['email'])
        || strlen($profile['email']) > 254 || !filter_var($profile['email'], FILTER_VALIDATE_EMAIL)
        || ($profile['email_verified'] ?? false) !== true) {
        throw new DomainException('profile_invalid');
    }
    $email = strtolower($profile['email']);
    $db->beginTransaction();
    try {
        $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
        $lookup = $db->prepare("SELECT u.id, u.name, u.email, u.role, u.account_status, u.can_create_properties, u.avatar_key, u.session_version FROM oauth_accounts o JOIN users u ON u.id = o.user_id WHERE o.provider = 'google' AND o.subject = ?");
        $lookup->execute([$profile['sub']]);
        $user = $lookup->fetch();
        if (!$user) {
            $lookup = $db->prepare('SELECT id, name, email, role, account_status, can_create_properties, avatar_key, session_version FROM users WHERE email = ? OR id IN (SELECT user_id FROM google_login_emails WHERE email = ?)');
            $lookup->execute([$email, $email]);
            $matches = $lookup->fetchAll();
            if (count($matches) > 1) {
                throw new DomainException('account_conflict');
            }
            $user = $matches[0] ?? null;
            if (!$user) {
                if ((int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn() === 0) {
                    throw new DomainException('admin_setup_required');
                }
                if (!$allowRegistration) {
                    throw new DomainException('registration_required');
                }
                if (!$legalAcknowledged) {
                    throw new DomainException('legal_acknowledgement_required');
                }
                if (!registration_enabled($db)) {
                    throw new DomainException('registration_disabled');
                }
                $name = isset($profile['name']) && is_string($profile['name']) ? trim($profile['name']) : '';
                $name = $name === '' ? $email : $name;
                $name = mb_substr($name, 0, 120);
                $insert = $db->prepare("INSERT INTO users (name, email, password_hash, role, account_status, email_verified_at, can_create_properties) VALUES (?, ?, ?, 'user', 'active', CURRENT_TIMESTAMP, 0)");
                $insert->execute([$name, $email, password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT)]);
                $user = [
                    'id' => (int)$db->lastInsertId(), 'name' => $name, 'email' => $email,
                    'role' => 'user', 'account_status' => 'active', 'can_create_properties' => false,
                    'email_verified_at' => (new DateTimeImmutable())->format('Y-m-d H:i:s'),
                    'avatar_key' => null, 'session_version' => 0,
                ];
            }
            if ($user['account_status'] !== 'disabled' && strtolower((string)$user['email']) === $email) {
                $verifiedAt = $db->prepare('SELECT email_verified_at FROM users WHERE id = ?');
                $verifiedAt->execute([(int)$user['id']]);
                if ($verifiedAt->fetchColumn() === null) {
                    $verify = $db->prepare("UPDATE users SET email_verified_at = CURRENT_TIMESTAMP, account_status = 'active' WHERE id = ? AND email_verified_at IS NULL AND account_status IN ('pending', 'active')");
                    $verify->execute([(int)$user['id']]);
                    if ($verify->rowCount() === 1) {
                        $user['account_status'] = 'active';
                    }
                }
            }
            if ($user['account_status'] !== 'active') {
                throw new DomainException('account_disabled');
            }
            $db->prepare("INSERT INTO oauth_accounts (user_id, provider, subject) VALUES (?, 'google', ?)")->execute([(int)$user['id'], $profile['sub']]);
        }
        if ($legalAcknowledged) {
            $db->prepare('UPDATE users SET privacy_policy_accepted_at = CURRENT_TIMESTAMP, usage_notice_accepted_at = CURRENT_TIMESTAMP WHERE id = ?')->execute([(int)$user['id']]);
        }
        if ($user['account_status'] !== 'active') {
            throw new DomainException('account_disabled');
        }
        $db->commit();
        $user['id'] = (int)$user['id'];
        $user['can_create_properties'] = (bool)$user['can_create_properties'];
        return $user;
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}
