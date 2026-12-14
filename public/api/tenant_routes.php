<?php
declare(strict_types=1);

if ($path === '/tenants' && $method === 'GET') {
    $query = $db->prepare("SELECT t.id, t.name, t.status, m.role FROM tenants t LEFT JOIN tenant_memberships m ON m.tenant_id = t.id AND m.user_id = ? WHERE m.user_id IS NOT NULL OR ? = 'admin' ORDER BY t.name, t.id");
    $query->execute([$userId, $user['role']]);
    $tenants = $query->fetchAll();
    foreach ($tenants as &$tenant) $tenant['id'] = (int)$tenant['id'];
    respond(['tenants' => $tenants]);
}

if (($path === '/tenants' || $path === '/tenants/join') && $method === 'POST') {
    $input = request_data();
    $db->beginTransaction();
    try {
        $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
        if ($path === '/tenants/join') {
            consume_tenant_invitation($db, $userId, (string)($input['invitation_code'] ?? ''));
            $id = null;
        } else {
            $id = create_tenant($db, $userId, (string)($input['name'] ?? ''));
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
    respond(['id' => $id, 'ok' => true], 201);
}

if (preg_match('#^/tenants/(\d+)/labels$#', $path, $labelMatches) && in_array($method, ['GET', 'PUT', 'DELETE'], true)) {
    $tenantId = (int)$labelMatches[1];
    $tenant = tenant_access($db, $user, $tenantId);
    if (!in_array($tenant['membership_role'], ['owner', 'user'], true)) {
        respond(['error' => 'Für diese Aktion ist eine Bearbeitungsberechtigung erforderlich.'], 403);
    }
    if ($method === 'GET') {
        $query = $db->prepare('SELECT tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id JOIN properties p ON p.id = t.property_id WHERE p.tenant_id = ?');
        $query->execute([$tenantId]);
        $labels = [];
        foreach ($query->fetchAll(PDO::FETCH_COLUMN) as $tenantLabel) {
            if (!in_array(mb_strtolower($tenantLabel), array_map('mb_strtolower', $labels), true)) $labels[] = $tenantLabel;
        }
        sort($labels, SORT_STRING);
        respond(['labels' => $labels]);
    }
    $input = request_data();
    if (!isset($input['label']) || !is_string($input['label']) || $input['label'] === '') {
        throw new DomainException('Bitte ein gültiges Label angeben.', 422);
    }
    $label = $input['label'];
    if ($method === 'PUT') {
        $newLabel = $input['new_label'] ?? null;
        if (!is_string($newLabel) || $newLabel === '' || mb_strlen($newLabel) > 100) {
            throw new DomainException('Bitte ein gültiges neues Label mit höchstens 100 Zeichen angeben.', 422);
        }
        if (preg_match('/[\s\p{Z}]/u', $newLabel)) {
            throw new DomainException('Neue Labels dürfen keine Leerzeichen enthalten.', 422);
        }
        if ($label === $newLabel) {
            respond(['ok' => true]);
        }
        $exact = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'BINARY tl.label = BINARY ?' : 'tl.label = ? COLLATE BINARY';
        $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
        $db->beginTransaction();
        try {
            $query = $db->prepare("SELECT t.id FROM transactions t JOIN properties p ON p.id = t.property_id WHERE p.tenant_id = ? AND EXISTS (SELECT 1 FROM transaction_labels tl WHERE tl.transaction_id = t.id AND $exact)$lock");
            $query->execute([$tenantId, $label]);
            $ids = $query->fetchAll(PDO::FETCH_COLUMN);
            $destination = $db->prepare('SELECT 1 FROM transaction_labels WHERE transaction_id = ? AND label = ?');
            $rename = $db->prepare('UPDATE transaction_labels SET label = ? WHERE transaction_id = ? AND ' . ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'BINARY label = BINARY ?' : 'label = ? COLLATE BINARY'));
            $delete = $db->prepare('DELETE FROM transaction_labels WHERE transaction_id = ? AND ' . ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'BINARY label = BINARY ?' : 'label = ? COLLATE BINARY'));
            $first = $db->prepare('SELECT label FROM transaction_labels WHERE transaction_id = ? ORDER BY position, label LIMIT 1');
            $update = $db->prepare('UPDATE transactions SET label = ? WHERE id = ?');
            foreach ($ids as $id) {
                $destination->execute([$id, $newLabel]);
                if ($destination->fetchColumn() !== false) {
                    $delete->execute([$id, $label]);
                } elseif ($label !== $newLabel) {
                    $rename->execute([$newLabel, $id, $label]);
                }
                $first->execute([$id]);
                $remaining = $first->fetchColumn();
                $update->execute([$remaining === false ? '' : $remaining, $id]);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        $query = $db->prepare('SELECT tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id JOIN properties p ON p.id = t.property_id WHERE p.tenant_id = ? ORDER BY tl.label');
        $query->execute([$tenantId]);
        $labels = [];
        foreach ($query->fetchAll(PDO::FETCH_COLUMN) as $tenantLabel) {
            if (!in_array(mb_strtolower($tenantLabel), array_map('mb_strtolower', $labels), true)) $labels[] = $tenantLabel;
        }
        sort($labels, SORT_STRING);
        respond(['ok' => true, 'labels' => $labels]);
    }
    $exact = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'BINARY tl.label = BINARY ?' : 'tl.label = ? COLLATE BINARY';
    $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
    $db->beginTransaction();
    try {
        $query = $db->prepare("SELECT t.id FROM transactions t JOIN properties p ON p.id = t.property_id WHERE p.tenant_id = ? AND EXISTS (SELECT 1 FROM transaction_labels tl WHERE tl.transaction_id = t.id AND $exact)$lock");
        $query->execute([$tenantId, $label]);
        $ids = $query->fetchAll(PDO::FETCH_COLUMN);
        $delete = $db->prepare("DELETE FROM transaction_labels WHERE transaction_id = ? AND " . ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'BINARY label = BINARY ?' : 'label = ? COLLATE BINARY'));
        $first = $db->prepare('SELECT label FROM transaction_labels WHERE transaction_id = ? ORDER BY position, label LIMIT 1');
        $update = $db->prepare('UPDATE transactions SET label = ? WHERE id = ?');
        foreach ($ids as $id) {
            $delete->execute([$id, $label]);
            $first->execute([$id]);
            $remaining = $first->fetchColumn();
            $update->execute([$remaining === false ? '' : $remaining, $id]);
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
    respond(['ok' => true]);
}

if (preg_match('#^/tenants/(\d+)(?:/(members|invitations|invitation-settings)(?:/(\d+))?)?$#', $path, $matches)) {
    $tenantId = (int)$matches[1];
    $resource = $matches[2] ?? '';
    $targetId = isset($matches[3]) ? (int)$matches[3] : null;
    if ($method === 'GET' && $resource === 'members' && $targetId === null) {
        tenant_access($db, $user, $tenantId, 'manage', $user['role'] === 'admin');
        $query = $db->prepare('SELECT u.id, u.name, u.email, m.role FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? ORDER BY u.name');
        $query->execute([$tenantId]);
        $members = $query->fetchAll();
        foreach ($members as &$member) $member['id'] = (int)$member['id'];
        respond(['members' => $members]);
    }
    if ($method === 'GET' && $resource === 'invitations' && $targetId === null) {
        tenant_access($db, $user, $tenantId, 'manage');
        $cleanup = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
            ? "DELETE FROM tenant_invitations WHERE tenant_id = ? AND used_at IS NULL AND revoked_at <= datetime('now', '-30 days')"
            : 'DELETE FROM tenant_invitations WHERE tenant_id = ? AND used_at IS NULL AND revoked_at <= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 30 DAY)';
        $db->prepare($cleanup)->execute([$tenantId]);
        $expiration = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
            ? "datetime(created_at, '+7 days')"
            : 'DATE_ADD(created_at, INTERVAL 7 DAY)';
        $query = $db->prepare("SELECT id, role, created_at, $expiration AS expires_at, CASE WHEN $expiration <= CURRENT_TIMESTAMP THEN 1 ELSE 0 END AS expired, used_at, revoked_at FROM tenant_invitations WHERE tenant_id = ? ORDER BY id DESC");
        $query->execute([$tenantId]);
        $invitations = $query->fetchAll();
        foreach ($invitations as &$invitation) $invitation['expired'] = (bool)$invitation['expired'];
        unset($invitation);
        respond(['invitations' => $invitations]);
    }
    if ($method === 'GET' && $resource === 'invitations' && $targetId !== null) {
        tenant_access($db, $user, $tenantId, 'manage');
        $query = $db->prepare('SELECT i.id, i.role, i.created_at, i.used_at, i.revoked_at, d.recipient_email, d.sender_email, d.sender_name, d.subject, d.email_template, d.tenant_name, d.link_base, d.encrypted_code FROM tenant_invitations i LEFT JOIN tenant_invitation_details d ON d.invitation_id = i.id WHERE i.tenant_id = ? AND i.id = ?');
        $query->execute([$tenantId, $targetId]);
        $invitation = $query->fetch();
        if (!$invitation) respond(['error' => 'Einladung nicht gefunden.'], 404);
        $invitation['code'] = $invitation['encrypted_code'] === null ? null : decrypt_invitation_code($invitation['encrypted_code'], $tenantId, $targetId);
        unset($invitation['encrypted_code']);
        respond(['invitation' => $invitation]);
    }
    if ($method === 'GET' && $resource === 'invitation-settings' && $targetId === null) {
        tenant_access($db, $user, $tenantId, 'manage');
        $query = $db->prepare('SELECT sender_email, email_template, subject FROM tenant_invitation_settings WHERE tenant_id = ?');
        $query->execute([$tenantId]);
        $settings = $query->fetch() ?: ['sender_email' => '', 'email_template' => '', 'subject' => ''];
        respond([
            'sender_email' => $settings['sender_email'],
            'email_template' => $settings['email_template'] !== '' ? $settings['email_template'] : default_tenant_invitation_email_template(),
            'subject' => $settings['subject'] !== '' ? $settings['subject'] : 'Einladung zu Salz & Kiefer',
        ]);
    }
    if (in_array($method, ['POST', 'PUT', 'DELETE'], true)) {
        $input = request_data();
        $files = [];
        $db->beginTransaction();
        try {
            // Serialize lifecycle, invitation consumption and last-owner changes.
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            tenant_access($db, $user, $tenantId, 'manage', $user['role'] === 'admin');
            if ($resource === '' && in_array($method, ['PUT', 'DELETE'], true)) {
                if ($method === 'DELETE') {
                    require_admin($user);
                    $query = $db->prepare('SELECT d.storage_key FROM documents d JOIN properties p ON p.id = d.property_id WHERE p.tenant_id = ?');
                    $query->execute([$tenantId]);
                    $files = $query->fetchAll(PDO::FETCH_COLUMN);
                    $db->prepare('DELETE FROM tenants WHERE id = ?')->execute([$tenantId]);
                } else {
                    $name = trim((string)($input['name'] ?? ''));
                    if ($name === '' || mb_strlen($name) > 160) throw new DomainException('Bitte einen gültigen Mandantennamen eingeben.', 422);
                    $query = $db->prepare('SELECT status FROM tenants WHERE id = ?');
                    $query->execute([$tenantId]);
                    $status = $input['status'] ?? $query->fetchColumn();
                    if (!in_array($status, ['active', 'suspended'], true)) throw new DomainException('Ungültiger Mandantenstatus.', 422);
                    if (isset($input['status'])) require_admin($user);
                    $db->prepare('UPDATE tenants SET name = ?, status = ? WHERE id = ?')->execute([$name, $status, $tenantId]);
                }
            } elseif ($resource === 'invitation-settings' && $method === 'PUT' && $targetId === null) {
                tenant_access($db, $user, $tenantId, 'manage');
                $settingsQuery = $db->prepare('SELECT sender_email, email_template, subject FROM tenant_invitation_settings WHERE tenant_id = ?');
                $settingsQuery->execute([$tenantId]);
                $settings = $settingsQuery->fetch() ?: ['sender_email' => '', 'email_template' => '', 'subject' => ''];
                $senderEmail = array_key_exists('sender_email', $input) ? $input['sender_email'] : $settings['sender_email'];
                $emailTemplate = array_key_exists('email_template', $input) ? $input['email_template'] : $settings['email_template'];
                $subject = array_key_exists('subject', $input) ? $input['subject'] : $settings['subject'];
                if (!is_string($senderEmail) || !is_string($emailTemplate) || !is_string($subject)) {
                    throw new DomainException('Bitte Absenderadresse und E-Mail-Text gültig eingeben.', 422);
                }
                $senderEmail = trim($senderEmail);
                if (array_key_exists('sender_email', $input) && ($senderEmail === '' || strlen($senderEmail) > 254 || filter_var($senderEmail, FILTER_VALIDATE_EMAIL) === false)) {
                    throw new DomainException('Bitte eine gültige Absenderadresse eingeben.', 422);
                }
                if (mb_strlen($emailTemplate) > 10000 || ($emailTemplate !== '' && !str_contains($emailTemplate, '{link}'))) {
                    throw new DomainException('Der E-Mail-Text darf höchstens 10.000 Zeichen enthalten und muss {link} enthalten.', 422);
                }
                if (preg_match('/[\x00-\x1F\x7F]/', $subject) || mb_strlen($subject) > 200) throw new DomainException('Der Betreff darf höchstens 200 Zeichen enthalten und keine Steuerzeichen.', 422);
                $subject = trim($subject);
                $sql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
                    ? 'INSERT INTO tenant_invitation_settings (tenant_id, sender_email, email_template, subject) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET sender_email = excluded.sender_email, email_template = excluded.email_template, subject = excluded.subject'
                    : 'INSERT INTO tenant_invitation_settings (tenant_id, sender_email, email_template, subject) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE sender_email = VALUES(sender_email), email_template = VALUES(email_template), subject = VALUES(subject)';
                $db->prepare($sql)->execute([$tenantId, $senderEmail, $emailTemplate, $subject]);
            } elseif ($resource === 'invitations' && $method === 'POST' && $targetId === null) {
                $tenant = tenant_access($db, $user, $tenantId, 'manage');
                $role = $input['role'] ?? 'user';
                if (!in_array($role, ['owner', 'user', 'viewer'], true)) throw new DomainException('Ungültige Mandantenrolle.', 422);
                $email = trim((string)($input['email'] ?? ''));
                if ($email !== '' && (strlen($email) > 254 || filter_var($email, FILTER_VALIDATE_EMAIL) === false)) {
                    throw new DomainException('Bitte eine gültige E-Mail-Adresse eingeben.', 422);
                }
                $settingsQuery = $db->prepare('SELECT sender_email, email_template, subject FROM tenant_invitation_settings WHERE tenant_id = ?');
                $settingsQuery->execute([$tenantId]);
                $settings = $settingsQuery->fetch() ?: ['sender_email' => '', 'email_template' => '', 'subject' => ''];
                $senderEmail = $input['sender_email'] ?? $settings['sender_email'];
                $template = $input['email_template'] ?? $settings['email_template'];
                if (!is_string($senderEmail) || !is_string($template)) throw new DomainException('Bitte Absenderadresse und E-Mail-Text gültig eingeben.', 422);
                $senderEmail = trim($senderEmail);
                if ($senderEmail === '' || strlen($senderEmail) > 254 || filter_var($senderEmail, FILTER_VALIDATE_EMAIL) === false) throw new DomainException('Bitte eine gültige Absenderadresse eingeben.', 422);
                if ($template === '') $template = default_tenant_invitation_email_template();
                if (mb_strlen($template) > 10000 || !str_contains($template, '{link}')) throw new DomainException('Der E-Mail-Text darf höchstens 10.000 Zeichen enthalten und muss {link} enthalten.', 422);
                $subject = $input['subject'] ?? $settings['subject'];
                $senderName = $input['sender_name'] ?? '';
                if (!is_string($subject) || !is_string($senderName)) throw new DomainException('Bitte Betreff und Absendername gültig eingeben.', 422);
                if (preg_match('/[\x00-\x1F\x7F]/', $subject) || mb_strlen($subject) > 200) throw new DomainException('Der Betreff darf höchstens 200 Zeichen enthalten und keine Steuerzeichen.', 422);
                if (preg_match('/[\x00-\x1F\x7F]/', $senderName) || mb_strlen($senderName) > 120) throw new DomainException('Der Absendername darf höchstens 120 Zeichen enthalten und keine Steuerzeichen.', 422);
                $subject = trim($subject);
                $senderName = trim($senderName);
                if ($subject === '') $subject = 'Einladung zu Salz & Kiefer';
                $saveTemplate = ($input['save_template'] ?? false);
                if (!is_bool($saveTemplate)) throw new DomainException('Ungültige Vorlagenauswahl.', 422);
                if ($saveTemplate) {
                    $sql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
                        ? 'INSERT INTO tenant_invitation_settings (tenant_id, sender_email, email_template) VALUES (?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET email_template = excluded.email_template'
                        : 'INSERT INTO tenant_invitation_settings (tenant_id, sender_email, email_template) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE email_template = VALUES(email_template)';
                    $db->prepare($sql)->execute([$tenantId, $settings['sender_email'], $template]);
                }
                $code = bin2hex(random_bytes(32));
                $db->prepare('INSERT INTO tenant_invitations (tenant_id, token_hash, role, created_by) VALUES (?, ?, ?, ?)')->execute([$tenantId, hash('sha256', $code), $role, $userId]);
                $invitationId = (int)$db->lastInsertId();
                $encryptedCode = encrypt_invitation_code($code, $tenantId, $invitationId);
                $appUrl = rtrim(getenv('APP_URL') ?: '', '/');
                $actualSender = $senderEmail;
                $db->prepare('INSERT INTO tenant_invitation_details (invitation_id, recipient_email, sender_email, sender_name, subject, email_template, tenant_name, link_base, encrypted_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([$invitationId, $email, $actualSender, $senderName, $subject, $template, $tenant['name'], $email !== '' ? $appUrl . '/' : $appBasePath . '/', $encryptedCode]);
                if ($email !== '') {
                    if ($appUrl === '') throw new DomainException('Die Anwendungs-URL ist nicht konfiguriert.', 503);
                    $link = $appUrl . '/?invite=' . rawurlencode($code);
                    if ($actualSender !== '' && filter_var($actualSender, FILTER_VALIDATE_EMAIL) === false) {
                        throw new DomainException('Die konfigurierte Absenderadresse ist ungültig.', 503);
                    }
                    $message = strtr($template, [
                        '{tenant}' => (string)$tenant['name'],
                        '{link}' => $link,
                        '{recipient}' => $email,
                    ]);
                    $headers = "Content-Type: text/plain; charset=UTF-8\r\n";
                    $displayName = $senderName !== '' ? encode_invitation_sender_name($senderName) . ' ' : '';
                    $headers .= "From: {$displayName}<{$actualSender}>\r\n";
                    $encodedSubject = mb_encode_mimeheader($subject, 'UTF-8', 'B', "\r\n");
                    if (!@mail($email, $encodedSubject, $message, $headers)) {
                        throw new DomainException('Die Einladungs-E-Mail konnte nicht versendet werden.', 502);
                    }
                }
                $db->commit();
                respond(['code' => $code, 'email_sent' => $email !== ''], 201);
            } elseif ($resource === 'invitations' && $method === 'DELETE' && $targetId !== null) {
                $query = $db->prepare('SELECT revoked_at, used_at FROM tenant_invitations WHERE id = ? AND tenant_id = ?');
                $query->execute([$targetId, $tenantId]);
                $invitation = $query->fetch();
                if ($invitation && $invitation['revoked_at'] !== null && $invitation['used_at'] === null) {
                    $db->prepare('DELETE FROM tenant_invitations WHERE id = ? AND tenant_id = ? AND revoked_at IS NOT NULL AND used_at IS NULL')->execute([$targetId, $tenantId]);
                } else {
                    $db->prepare('UPDATE tenant_invitations SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND revoked_at IS NULL')->execute([$targetId, $tenantId]);
                }
            } elseif ($resource === 'members' && $targetId !== null && in_array($method, ['PUT', 'DELETE'], true)) {
                $role = $input['role'] ?? '';
                if ($method === 'PUT' && !in_array($role, ['owner', 'user', 'viewer'], true)) throw new DomainException('Ungültige Mandantenrolle.', 422);
                $query = $db->prepare('SELECT role FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?');
                $query->execute([$tenantId, $targetId]);
                $oldRole = $query->fetchColumn();
                if ($oldRole === false) throw new DomainException('Mitglied nicht gefunden.', 404);
                if ($oldRole === 'owner' && ($method === 'DELETE' || $role !== 'owner')) {
                    $query = $db->prepare("SELECT COUNT(*) FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND m.role = 'owner' AND u.account_status = 'active' AND m.user_id <> ?");
                    $query->execute([$tenantId, $targetId]);
                    if ((int)$query->fetchColumn() === 0) throw new DomainException('Der letzte aktive Owner darf nicht entfernt oder herabgestuft werden.', 409);
                }
                if ($method === 'DELETE') {
                    $db->prepare('DELETE FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?')->execute([$tenantId, $targetId]);
                } else {
                    $db->prepare('UPDATE tenant_memberships SET role = ? WHERE tenant_id = ? AND user_id = ?')->execute([$role, $tenantId, $targetId]);
                }
            } else {
                throw new DomainException('Diese Aktion ist nicht verfügbar.', 405);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        $storage = rtrim(getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage', DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR;
        $failed = false;
        foreach ($files as $key) {
            if (is_file($storage . $key) && !unlink($storage . $key)) {
                error_log('Tenant deletion: could not remove document ' . $key);
                $failed = true;
            }
        }
        if ($failed) respond(['error' => 'Mandant gelöscht, aber Dokumentendateien konnten nicht vollständig entfernt werden. Bitte den Betreiber kontaktieren.'], 500);
        respond(['ok' => true]);
    }
}
