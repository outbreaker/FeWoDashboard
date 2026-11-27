<?php
declare(strict_types=1);

function requested_tenant_id(): ?int
{
    $value = $_SERVER['HTTP_X_TENANT_ID'] ?? ($_GET['tenant_id'] ?? null);
    if ($value === null || $value === '') return null;
    $id = filter_var($value, FILTER_VALIDATE_INT);
    if (!$id || $id < 1) respond(['error' => 'Ungültiger Mandant.'], 422);
    return $id;
}

function tenant_access(PDO $db, array $user, int $tenantId, string $permission = 'view', bool $allowSuspended = false): array
{
    $query = $db->prepare('SELECT t.*, m.role AS membership_role FROM tenants t LEFT JOIN tenant_memberships m ON m.tenant_id = t.id AND m.user_id = ? WHERE t.id = ?');
    $query->execute([(int)$user['id'], $tenantId]);
    $tenant = $query->fetch();
    $canManage = $permission === 'manage' && $user['role'] === 'admin';
    if (!$tenant || (!$canManage && (!$tenant['membership_role'] || ($permission !== 'view' && $tenant['membership_role'] !== 'owner')))) {
        respond(['error' => 'Keine Berechtigung für diesen Mandanten.'], 403);
    }
    if (!$allowSuspended && $tenant['status'] !== 'active') {
        respond(['error' => 'Dieser Mandant ist gesperrt.'], 403);
    }
    return $tenant;
}

function create_tenant(PDO $db, int $userId, string $name): int
{
    $name = trim($name);
    if ($name === '' || mb_strlen($name) > 160) {
        throw new DomainException('Bitte einen Mandantennamen mit maximal 160 Zeichen eingeben.', 422);
    }
    $db->prepare('INSERT INTO tenants (name, created_by) VALUES (?, ?)')->execute([$name, $userId]);
    $id = (int)$db->lastInsertId();
    $db->prepare("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (?, ?, 'owner')")->execute([$id, $userId]);
    return $id;
}

function default_tenant_invitation_email_template(): string
{
    return "Hallo,\n\n{tenant} lädt dich ein, dem Mandanten bei Salz & Kiefer beizutreten. Melde dich über diesen Link an, um die Einladung anzunehmen:\n{link}\n\nDer Link ist sieben Tage gültig. Falls du diese Einladung nicht erwartest, kannst du diese E-Mail ignorieren.";
}

function encode_invitation_sender_name(string $name): string
{
    $words = [];
    for ($offset = 0, $length = strlen($name); $offset < $length;) {
        $chunk = mb_strcut($name, $offset, 42, 'UTF-8');
        $words[] = '=?UTF-8?B?' . base64_encode($chunk) . '?=';
        $offset += strlen($chunk);
    }
    return implode("\r\n ", $words);
}

function invitation_encryption_key(): string
{
    $key = getenv('INVITATION_ENCRYPTION_KEY') ?: '';
    if (!preg_match('/\A[0-9a-fA-F]{64}\z/', $key)) {
        throw new DomainException('Der Betreiber muss INVITATION_ENCRYPTION_KEY als 64-stelligen Hexadezimalschlüssel konfigurieren.', 422);
    }
    return hex2bin($key);
}

function encrypt_invitation_code(string $code, int $tenantId, int $invitationId): string
{
    $nonce = random_bytes(12);
    $tag = '';
    $encrypted = openssl_encrypt($code, 'aes-256-gcm', invitation_encryption_key(), OPENSSL_RAW_DATA, $nonce, $tag, $tenantId . ':' . $invitationId);
    if ($encrypted === false) throw new RuntimeException('Could not encrypt invitation code.');
    return base64_encode($nonce . $tag . $encrypted);
}

function decrypt_invitation_code(string $encrypted, int $tenantId, int $invitationId): ?string
{
    $data = base64_decode($encrypted, true);
    if ($data === false || strlen($data) !== 92) return null;
    $code = openssl_decrypt(substr($data, 28), 'aes-256-gcm', invitation_encryption_key(), OPENSSL_RAW_DATA, substr($data, 0, 12), substr($data, 12, 16), $tenantId . ':' . $invitationId);
    return is_string($code) && preg_match('/\A[a-f0-9]{64}\z/', $code) ? $code : null;
}

function consume_tenant_invitation(PDO $db, int $userId, string $code): void
{
    $code = trim($code);
    if (strlen($code) !== 64 || !ctype_xdigit($code)) {
        throw new DomainException('Der Einladungscode ist ungültig oder bereits verbraucht.', 422);
    }
    // The caller holds admin_bootstrap_lock throughout registration/join and membership changes.
    $expiration = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
        ? "datetime(i.created_at, '+7 days')"
        : 'DATE_ADD(i.created_at, INTERVAL 7 DAY)';
    $query = $db->prepare("SELECT i.* FROM tenant_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ? AND i.used_at IS NULL AND i.revoked_at IS NULL AND $expiration > CURRENT_TIMESTAMP AND t.status = 'active'");
    $query->execute([hash('sha256', $code)]);
    $invitation = $query->fetch();
    if (!$invitation) throw new DomainException('Der Einladungscode ist ungültig oder bereits verbraucht.', 422);
    $member = $db->prepare('SELECT 1 FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?');
    $member->execute([$invitation['tenant_id'], $userId]);
    if ($member->fetchColumn()) throw new DomainException('Du bist bereits Mitglied dieses Mandanten.', 409);
    $consumeExpiration = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
        ? "datetime(created_at, '+7 days')"
        : 'DATE_ADD(created_at, INTERVAL 7 DAY)';
    $consume = $db->prepare("UPDATE tenant_invitations SET used_at = CURRENT_TIMESTAMP, used_by = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND $consumeExpiration > CURRENT_TIMESTAMP");
    $consume->execute([$userId, $invitation['id']]);
    if ($consume->rowCount() !== 1) throw new DomainException('Der Einladungscode wurde bereits verbraucht.', 422);
    $db->prepare('INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (?, ?, ?)')->execute([$invitation['tenant_id'], $userId, $invitation['role']]);
}
