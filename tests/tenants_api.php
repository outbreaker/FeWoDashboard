<?php
declare(strict_types=1);

$directory = sys_get_temp_dir() . '/fewo-tenants-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
mkdir($directory . '/documents', 0700);
$server = null;
$db = null;
$checks = 0;
$statusFailures = [];
$equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
    if ($actual !== $expected) {
        throw new RuntimeException("$label: expected " . json_encode($expected) . ', got ' . json_encode($actual));
    }
    $checks++;
};
try {
    $options = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC];
    $upgrade = new PDO('sqlite::memory:', null, null, $options);
    $upgrade->exec('PRAGMA foreign_keys = ON');
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        if (basename($migration) === '012_tenants.sqlite.sql') {
            $upgrade->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES
                (1, 'old-owner@example.test', '', 'Old owner', 'active'),
                (2, 'second-owner@example.test', '', 'Second owner', 'active'),
                (3, 'editor@example.test', '', 'Editor', 'active'),
                (4, 'viewer@example.test', '', 'Viewer', 'active'),
                (5, 'denied@example.test', '', 'Denied', 'active')");
            $upgrade->exec("INSERT INTO properties (id, user_id, name, purchase_price) VALUES
                (11, 1, 'First legacy property', 12345.67), (12, 1, 'Second legacy property', 76543.21),
                (21, 2, 'Other legacy property', 42)");
            $upgrade->exec("INSERT INTO property_access (user_id, property_id, can_view, can_edit, granted_by) VALUES
                (1, 11, 1, 0, 1), (3, 11, 1, 0, 1), (3, 12, 1, 1, 1),
                (4, 11, 1, 0, 1), (4, 21, 1, 1, 2), (5, 11, 0, 1, 1)");
            $before = $upgrade->query('SELECT * FROM properties ORDER BY id')->fetchAll();
        }
        $upgrade->exec((string)file_get_contents($migration));
    }
    $after = $upgrade->query('SELECT * FROM properties ORDER BY id')->fetchAll();
    $equal('Upgrade leaves the AfA start date unset for legacy properties', array_column($after, 'afa_start_date'), [null, null, null]);
    foreach ($after as &$property) unset($property['tenant_id'], $property['building_price'], $property['afa_start_date']);
    unset($property);
    $equal('Populated upgrade preserves every property field', $after, $before);
    $equal('Migration derives legacy building values from percentages', array_map('floatval', $upgrade->query('SELECT building_price FROM properties ORDER BY id')->fetchAll(PDO::FETCH_COLUMN)), [9876.54, 61234.57, 33.6]);
    $equal('Upgrade groups properties by legacy owner', $upgrade->query('SELECT tenant_id FROM properties ORDER BY id')->fetchAll(PDO::FETCH_COLUMN), [1, 1, 2]);
    $equal('Upgrade creates tenants only for property owners', (int)$upgrade->query('SELECT COUNT(*) FROM tenants')->fetchColumn(), 2);
    $equal('Legacy owners remain owners despite read-only self grant', $upgrade->query('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 1')->fetchColumn(), 'owner');
    $equal('Upgrade takes maximum grant across owner properties', $upgrade->query('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 3')->fetchColumn(), 'user');
    $equal('Upgrade preserves viewer membership', $upgrade->query('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 4')->fetchColumn(), 'viewer');
    $equal('Upgrade preserves independent membership roles', $upgrade->query('SELECT role FROM tenant_memberships WHERE tenant_id = 2 AND user_id = 4')->fetchColumn(), 'user');
    $equal('Invisible legacy grants do not authorize membership', (int)$upgrade->query('SELECT COUNT(*) FROM tenant_memberships WHERE user_id = 5')->fetchColumn(), 0);
    foreach (["INSERT INTO properties (user_id, name) VALUES (1, 'Missing tenant')", 'UPDATE properties SET tenant_id = NULL WHERE id = 11'] as $sql) {
        try {
            $upgrade->exec($sql);
            throw new RuntimeException('Nullable tenant_id accepted');
        } catch (PDOException $error) {
            $equal('SQLite enforces required tenant_id', str_contains($error->getMessage(), 'tenant_id is required'), true);
        }
    }
    $upgrade = null;

    $db = new PDO('sqlite:' . $directory . '/database.sqlite', null, null, $options);
    $db->exec('PRAGMA foreign_keys = ON');
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        $db->exec((string)file_get_contents($migration));
    }
    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    if ($socket === false) throw new RuntimeException($error);
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $server = proc_open(
        [PHP_BINARY, '-d', 'session.save_path=' . $directory, '-d', 'upload_tmp_dir=' . $directory, '-d', 'sendmail_path=/usr/bin/tee ' . escapeshellarg($directory . '/mail.log'), '-S', $address, __DIR__ . '/fixtures/oauth_router.php'],
        [0 => ['pipe', 'r'], 1 => ['file', $directory . '/server.log', 'a'], 2 => ['file', $directory . '/server.log', 'a']],
        $pipes, null, array_merge(getenv(), [
            'DB_DRIVER' => 'sqlite', 'DB_DATABASE' => $directory . '/database.sqlite',
            'APP_STORAGE_PATH' => $directory, 'ADMIN_REGISTRATION_CODE' => 'tenant-admin-code',
            'APP_MAIL_FROM' => 'dashboard@example.test', 'TURNSTILE_SITE_KEY' => 'test-site-key', 'TURNSTILE_SECRET_KEY' => 'test-secret-key',
            'APP_ENV' => 'local', 'APP_URL' => 'http://example.test', 'INVITATION_ENCRYPTION_KEY' => str_repeat('a1', 32), 'XDEBUG_MODE' => 'off',
        ])
    );
    if (!is_resource($server)) throw new RuntimeException('Could not start tenant API server');
    fclose($pipes[0]);
    $ready = false;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $connection = @stream_socket_client('tcp://' . $address, $errno, $error, 0.1);
        if ($connection !== false) {
            fclose($connection);
            $ready = true;
            break;
        }
        usleep(20000);
    }
    if (!$ready) throw new RuntimeException('Tenant API server did not become ready');
    $cookies = [];
    $tokens = [];
    $requestNumber = 0;
    $request = static function (
        string $path, int $status = 200, string $method = 'GET', ?array $body = null,
        string $actor = 'owner', int|string|null $tenant = null, bool $json = true
    ) use ($address, &$cookies, &$tokens, &$checks, &$statusFailures, &$requestNumber): mixed {
        $headers = ['Content-Type: application/json', 'X-CSRF-Token: ' . ($tokens[$actor] ?? '')];
        $headers[] = 'X-Test-Client-IP: 192.0.2.' . (++$requestNumber % 254 + 1);
        if (isset($cookies[$actor])) $headers[] = 'Cookie: PHPSESSID=' . $cookies[$actor];
        if ($tenant !== null) $headers[] = 'X-Tenant-ID: ' . $tenant;
        $context = stream_context_create(['http' => [
            'method' => $method, 'header' => implode("\r\n", $headers),
            'content' => $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR),
            'follow_location' => 0, 'ignore_errors' => true, 'timeout' => 10,
        ]]);
        $response = file_get_contents('http://' . $address . '/api' . $path, false, $context);
        $responseHeaders = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : $http_response_header;
        if ($response === false) throw new RuntimeException("Request failed: $actor $method $path");
        if (!str_contains($responseHeaders[0] ?? '', " $status ")) {
            $failure = "$actor $method $path (tenant " . ($tenant ?? 'all') . "): expected $status, got " . ($responseHeaders[0] ?? 'none') . ' ' . $response;
            if ($status < 400) throw new RuntimeException($failure);
            $statusFailures[] = $failure;
        }
        foreach ($responseHeaders as $header) {
            if (preg_match('/^Set-Cookie: PHPSESSID=([^;]+)/i', $header, $match)) $cookies[$actor] = $match[1];
        }
        $data = $json ? json_decode($response, true, 512, JSON_THROW_ON_ERROR) : $response;
        if ($json && isset($data['csrf'])) $tokens[$actor] = $data['csrf'];
        $checks++;
        return $data;
    };
    $register = static function (string $actor, array $extra = [], int $status = 201) use ($request, $directory, $equal): array {
        $request('/session', actor: $actor);
        $data = $request('/register', $status, 'POST', array_merge([
            'name' => ucfirst($actor), 'email' => "$actor@example.test", 'password' => 'TenantPassword123!',
            'password_confirmation' => 'TenantPassword123!',
            'privacy_policy_accepted' => true, 'usage_notice_accepted' => true, 'captcha_token' => 'valid-captcha',
        ], $extra), $actor);
        $request('/session', actor: $actor);
        if ($status !== 201) return [];
        $mail = (string)file_get_contents($directory . '/mail.log');
        preg_match_all('/token=([A-Za-z0-9_-]{43})/', $mail, $matches);
        $verificationToken = end($matches[1]);
        $equal('Registration sends a verification token', is_string($verificationToken), true);
        $request('/email-verification/confirm?token=' . $verificationToken, 303, actor: $actor, json: false);
        $login = $request('/login', 200, 'POST', ['email' => "$actor@example.test", 'password' => 'TenantPassword123!'], $actor);
        return $login['user'];
    };
    $invite = static function (int $tenant, string $role, string $actor = 'owner') use ($request, $equal, $db): string {
        $result = $request("/tenants/$tenant/invitations", 201, 'POST', ['role' => $role, 'sender_email' => 'smoke-sender@example.test'], $actor);
        $equal('Invitation email is optional', $result['email_sent'], false);
        $code = $result['code'];
        $equal('Invitation is a 256-bit hex code', preg_match('/^[a-f0-9]{64}$/D', $code), 1);
        $statement = $db->prepare('SELECT token_hash FROM tenant_invitations WHERE token_hash = ?');
        $statement->execute([hash('sha256', $code)]);
        $equal('Only hashed invitation is persisted', $statement->fetchColumn(), hash('sha256', $code));
        return $code;
    };

    $register('invalid-bootstrap', ['registration_code' => 'wrong'], 403);
    $equal('Failed bootstrap rolls back account', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn(), 0);
    $admin = $register('admin', ['registration_code' => 'tenant-admin-code']);
    $equal('Bootstrap creates global administrator', $admin['role'], 'admin');
    $equal('Administrator has no implicit tenant', $request('/tenants', actor: 'admin')['tenants'], []);
    $owner = $register('owner', ['tenant_name' => 'Alpha']);
    $equal('Tenant registration remains global user', $owner['role'], 'user');
    $equal('Verified registrations are active', $owner['account_status'], 'active');
    $alphaTenant = $request('/tenants')['tenants'][0];
    $alpha = $alphaTenant['id'];
    $equal('Tenant list contract', array_keys($alphaTenant), ['id', 'name', 'status', 'role']);
    $equal('Creator has owner membership', $alphaTenant['role'], 'owner');
    $foreign = $register('foreign', ['tenant_name' => 'Beta']);
    $beta = $request('/tenants', actor: 'foreign')['tenants'][0]['id'];
    $bare = $register('bare');
    $equal('Registration without create or join has no tenant', $request('/tenants', actor: 'bare')['tenants'], []);
    $equal('Unassigned user has no property data', $request('/properties', actor: 'bare')['properties'], []);
    $request('/properties', 422, 'POST', ['name' => 'No selected tenant']);
    $propertyA = $request('/properties', 201, 'POST', ['name' => 'ALPHA-SECRET', 'address' => 'Alpha destination', 'purchase_price' => 1000, 'building_price' => 600.30, 'building_share' => 80], tenant: $alpha)['id'];
    $propertyB = $request('/properties', 201, 'POST', ['name' => 'BETA-SECRET', 'address' => 'Beta destination', 'purchase_price' => 2000], 'foreign', $beta)['id'];
    $alphaProperties = $request('/properties', tenant: $alpha)['properties'];
    $savedProperty = array_values(array_filter($alphaProperties, static fn(array $property): bool => (int)$property['id'] === $propertyA))[0];
    $equal('Property saves exact building price', (float)$savedProperty['building_price'], 600.30);
    $equal('Property derives percentage from exact building price', (float)$savedProperty['building_share'], 60.03);
    $equal('Property saves complementary land percentage', (float)$savedProperty['land_share'], 39.97);
    $equal('Deprecated property creation flag does not block owner', $owner['can_create_properties'], false);
    $profileInput = [
        'client_name' => 'Alpha Client', 'client_address' => 'Alpha address', 'tax_number' => 'ALPHA-TAX',
        'tax_id' => 'ALPHA-ID', 'advisor_name' => 'Alpha Advisor', 'advisor_email' => 'tax@example.test',
        'advisor_phone' => '+49 123 456',
    ];
    $equal('Tenant tax profile starts empty', $request('/tax/profile', actor: 'owner', tenant: $alpha)['profile'], array_fill_keys(array_keys($profileInput), ''));
    $equal('Tenant owner can edit tax profile', $request('/tax/profile', actor: 'owner', tenant: $alpha)['can_edit'], true);
    $equal('Tenant owner saves own tax profile', $request('/tax/profile', 200, 'PUT', $profileInput, 'owner', $alpha)['profile'], $profileInput);
    $equal('Other tenant cannot read tax profile', isset($request('/tax/profile', 403, actor: 'foreign', tenant: $alpha)['error']), true);
    $equal('Other tenant tax profile remains separate', $request('/tax/profile', actor: 'foreign', tenant: $beta)['profile'], array_fill_keys(array_keys($profileInput), ''));
    $exportInput = ['tenant_id' => $alpha, 'format' => 'pdf', 'year' => 2026, 'property_id' => $propertyA];
    $createdExport = $request('/tax/export-history', 201, 'POST', $exportInput, 'owner', $alpha)['entry'];
    $equal('Tax export history records format, year, scope, and tenant', [
        $createdExport['export_format'], (int)$createdExport['tax_year'], $createdExport['property_name'], $createdExport['tenant_name'],
    ], ['pdf', 2026, 'ALPHA-SECRET', 'Alpha']);
    $equal('Tax export history lists only the selected tenant record', count($request('/tax/export-history', actor: 'owner', tenant: $alpha)['history']), 1);
    $equal('Tax export history is separate per tenant', $request('/tax/export-history', actor: 'foreign', tenant: $beta)['history'], []);
    $request('/tax/export-history', 403, 'POST', $exportInput, 'foreign', $alpha);
    $request('/tax/export-history', 422, 'POST', [...$exportInput, 'format' => 'json'], 'owner', $alpha);
    $request('/tax/export-history', 422, 'POST', [...$exportInput, 'year' => 2101], 'owner', $alpha);
    $request('/tax/export-history', 403, 'POST', [...$exportInput, 'property_id' => $propertyB], 'owner', $alpha);
    $request('/tax/export-history', 409, 'POST', [...$exportInput, 'tenant_id' => $beta], 'owner', $alpha);
    $request('/tax/export-history', 422, 'POST', ['format' => 'pdf', 'year' => 2026], 'owner');
    $defaultInvitationSettings = $request("/tenants/$alpha/invitation-settings", actor: 'owner');
    $equal('Invitation settings expose the standard subject', $defaultInvitationSettings['subject'], 'Einladung zu Salz & Kiefer');
    $equal('Invitation settings expose default message template', str_contains($defaultInvitationSettings['email_template'], '{link}'), true);
    $equal('Invitation settings start with tenant-specific sender unset', $defaultInvitationSettings['sender_email'], '');
    $equal('Invitation settings do not expose server sender fallback', array_key_exists('default_sender_email', $defaultInvitationSettings), false);
    $detailColumns = array_column($db->query('PRAGMA table_info(tenant_invitation_details)')->fetchAll(), 'name');
    $equal('Invitation details schema stores custom subject and sender name', in_array('subject', $detailColumns, true) && in_array('sender_name', $detailColumns, true), true);
    $request("/tenants/$beta/invitations", 422, 'POST', ['role' => 'viewer'], 'foreign');
    $customInvitationSettings = [
        'sender_email' => 'einladung@alpha.example.test',
        'email_template' => "Hallo {recipient},\n{tenant} lädt dich ein: {link}",
    ];
    $request("/tenants/$alpha/invitation-settings", 200, 'PUT', $customInvitationSettings, 'owner');
    $request("/tenants/$alpha/invitation-settings", 200, 'PUT', ['subject' => 'Willkommen im Urlaub'], 'owner');
    $subjectSettings = $request("/tenants/$alpha/invitation-settings", actor: 'owner');
    $equal('Saved subject can be loaded', $subjectSettings['subject'], 'Willkommen im Urlaub');
    $equal('Saving subject preserves sender', $subjectSettings['sender_email'], $customInvitationSettings['sender_email']);
    $equal('Saving subject preserves template', $subjectSettings['email_template'], $customInvitationSettings['email_template']);
    $equal('Subject defaults are tenant-specific', $request("/tenants/$beta/invitation-settings", actor: 'foreign')['subject'], 'Einladung zu Salz & Kiefer');
    $request("/tenants/$alpha/invitation-settings", 403, 'PUT', ['subject' => 'Unberechtigt'], 'foreign');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['subject' => "Text\r\nBcc: other@example.test"], 'owner');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['subject' => str_repeat('a', 201)], 'owner');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['subject' => null], 'owner');
    $equal('Invalid subject updates preserve default', $request("/tenants/$alpha/invitation-settings", actor: 'owner')['subject'], 'Willkommen im Urlaub');
    $equal('Owner saves invitation sender and template', array_intersect_key($request("/tenants/$alpha/invitation-settings", actor: 'owner'), $customInvitationSettings), $customInvitationSettings);
    $equal('Invitation settings remain separate per tenant', $request("/tenants/$beta/invitation-settings", actor: 'foreign')['sender_email'], '');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['sender_email' => "valid@example.test\r\nBcc: other@example.test", 'email_template' => 'Hello'], 'owner');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['sender_email' => ''], 'owner');
    $request("/tenants/$alpha/invitation-settings", 403, 'PUT', $customInvitationSettings, 'foreign');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['sender_email' => '', 'email_template' => 'Ohne Link'], 'owner');
    $sent = $request("/tenants/$alpha/invitations", 201, 'POST', [
        'role' => 'viewer', 'email' => 'guest@example.test', 'sender_email' => 'sender@example.test',
        'email_template' => "Hallo {recipient}, {tenant}: {link}", 'subject' => 'Willkommen bei Salz & Kiefer',
        'sender_name' => 'Ferienwohnung Küste',
    ]);
    $equal('Invitation email is sent', $sent['email_sent'], true);
    $sentRow = $db->prepare('SELECT i.id, d.encrypted_code FROM tenant_invitations i JOIN tenant_invitation_details d ON d.invitation_id = i.id WHERE i.token_hash = ?');
    $sentRow->execute([hash('sha256', $sent['code'])]);
    $sentDetails = $sentRow->fetch();
    $sentRow->closeCursor();
    $sentId = (int)$sentDetails['id'];
    $equal('Database does not store raw invitation code', str_contains($sentDetails['encrypted_code'], $sent['code']), false);
    $detail = $request("/tenants/$alpha/invitations/$sentId")['invitation'];
    $equal('Owner can recover original invitation code', $detail['code'], $sent['code']);
    $equal('Invitation recipient is retained', $detail['recipient_email'], 'guest@example.test');
    $equal('Invitation sender is retained', $detail['sender_email'], 'sender@example.test');
    $equal('Invitation sender name is retained', $detail['sender_name'], 'Ferienwohnung Küste');
    $equal('Invitation subject is retained', $detail['subject'], 'Willkommen bei Salz & Kiefer');
    $equal('One-off subject does not overwrite default', $request("/tenants/$alpha/invitation-settings", actor: 'owner')['subject'], 'Willkommen im Urlaub');
    $equal('Invitation text is retained', $detail['email_template'], 'Hallo {recipient}, {tenant}: {link}');
    $mail = (string)file_get_contents($directory . '/mail.log');
    $equal('Sent message uses the selected sender', str_contains($mail, '<sender@example.test>'), true);
    $equal('Sent message uses the selected sender name', str_contains($mail, '=?UTF-8?B?' . base64_encode('Ferienwohnung Küste') . '?= <sender@example.test>'), true);
    $equal('Sent message uses the selected subject', str_contains($mail, 'Subject: ' . mb_encode_mimeheader('Willkommen bei Salz & Kiefer', 'UTF-8', 'B', "\r\n")), true);
    $equal('Sent message substitutes tenant, recipient and original link', str_contains($mail, 'Hallo guest@example.test, Alpha: http://example.test/?invite=' . $sent['code']), true);
    $request("/tenants/$alpha/invitations", 201, 'POST', [
        'role' => 'viewer', 'email' => 'punctuation@example.test', 'sender_email' => 'sender@example.test',
        'sender_name' => 'Smith, Inc.',
    ]);
    $mail = (string)file_get_contents($directory . '/mail.log');
    $equal('ASCII sender punctuation remains inside its encoded name', str_contains($mail, '=?UTF-8?B?' . base64_encode('Smith, Inc.') . '?= <sender@example.test>'), true);
    $savedSettings = $request("/tenants/$alpha/invitation-settings");
    $equal('One-off sender does not overwrite default', $savedSettings['sender_email'], $customInvitationSettings['sender_email']);
    $equal('One-off message does not overwrite template', $savedSettings['email_template'], $customInvitationSettings['email_template']);
    $request("/tenants/$alpha/invitations", 201, 'POST', ['role' => 'viewer', 'sender_email' => 'sender@example.test', 'email_template' => 'New template: {link}', 'save_template' => true]);
    $request("/tenants/$alpha/invitations", 422, 'POST', ['role' => 'viewer', 'sender_email' => 'sender@example.test', 'subject' => "Valid\r\nBcc: other@example.test"]);
    $request("/tenants/$alpha/invitations", 422, 'POST', ['role' => 'viewer', 'sender_email' => 'sender@example.test', 'sender_name' => "Valid\r\nBcc: other@example.test"]);
    $equal('Template is saved when requested', $request("/tenants/$alpha/invitation-settings")['email_template'], 'New template: {link}');
    $equal('Saving template with invitation preserves sender default', $request("/tenants/$alpha/invitation-settings")['sender_email'], $customInvitationSettings['sender_email']);
    $equal('Saving template with invitation preserves subject default', $request("/tenants/$alpha/invitation-settings")['subject'], 'Willkommen im Urlaub');
    $request("/tenants/$alpha/invitation-settings", 200, 'PUT', ['sender_email' => 'new-default@example.test'], 'owner');
    $savedSettings = $request("/tenants/$alpha/invitation-settings", actor: 'owner');
    $equal('Sender default is saved independently', $savedSettings['sender_email'], 'new-default@example.test');
    $equal('Saving sender leaves template unchanged', $savedSettings['email_template'], 'New template: {link}');
    $request("/tenants/$alpha/invitation-settings", 200, 'PUT', ['email_template' => 'Saved default: {link}'], 'owner');
    $savedSettings = $request("/tenants/$alpha/invitation-settings", actor: 'owner');
    $equal('Template default can be reloaded', $savedSettings['email_template'], 'Saved default: {link}');
    $equal('Saving template leaves sender unchanged', $savedSettings['sender_email'], 'new-default@example.test');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['sender_email' => null], 'owner');
    $request("/tenants/$alpha/invitation-settings", 422, 'PUT', ['email_template' => 'Missing link'], 'owner');
    $equal('Invalid default update leaves settings unchanged', $request("/tenants/$alpha/invitation-settings", actor: 'owner'), $savedSettings);
    $request("/tenants/$alpha/invitation-settings", 200, 'PUT', ['email_template' => ''], 'owner');
    $equal('Empty template reloads server default', $request("/tenants/$alpha/invitation-settings", actor: 'owner')['email_template'], $defaultInvitationSettings['email_template']);
    $defaultSubjectInvite = $request("/tenants/$alpha/invitations", 201, 'POST', ['role' => 'viewer'], 'owner');
    $defaultSubjectId = $db->prepare('SELECT id FROM tenant_invitations WHERE token_hash = ?');
    $defaultSubjectId->execute([hash('sha256', $defaultSubjectInvite['code'])]);
    $defaultSubjectInvitationId = $defaultSubjectId->fetchColumn();
    $defaultSubjectId->closeCursor();
    $equal('Invitation without explicit subject uses tenant default', $request("/tenants/$alpha/invitations/$defaultSubjectInvitationId", actor: 'owner')['invitation']['subject'], 'Willkommen im Urlaub');
    $request("/tenants/$alpha/invitation-settings", 200, 'PUT', ['subject' => ''], 'owner');
    $equal('Empty subject restores standard subject', $request("/tenants/$alpha/invitation-settings", actor: 'owner')['subject'], 'Einladung zu Salz & Kiefer');
    $equal('Default updates remain tenant scoped', $request("/tenants/$beta/invitation-settings", actor: 'foreign')['sender_email'], '');
    $request("/tenants/$alpha/invitations/$sentId", 403, actor: 'foreign');
    $request("/tenants/$beta/invitations/$sentId", 404, actor: 'foreign');
    $db->prepare('INSERT INTO tenant_invitations (tenant_id, token_hash, role, created_by) VALUES (?, ?, ?, ?)')->execute([$alpha, hash('sha256', 'legacy-invite'), 'viewer', $owner['id']]);
    $legacyId = (int)$db->lastInsertId();
    $legacy = $request("/tenants/$alpha/invitations/$legacyId")['invitation'];
    $equal('Legacy invitation data is explicitly unavailable', $legacy['code'], null);

    $usersBefore = (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn();
    $register('bad-code', ['invitation_code' => str_repeat('0', 64)], 422);
    $equal('Bad invitation rolls back registration', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn(), $usersBefore);
    $code = $invite($alpha, 'viewer');
    $register('both-options', ['tenant_name' => 'Must roll back', 'invitation_code' => $code], 422);
    $equal('Mutually exclusive options roll back user', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn(), $usersBefore);
    $equal('Mutually exclusive options create no tenant', (int)$db->query('SELECT COUNT(*) FROM tenants')->fetchColumn(), 2);
    $viewer = $register('viewer', ['invitation_code' => $code]);
    $equal('Invitation registration gets intended role', $request('/tenants', actor: 'viewer')['tenants'][0]['role'], 'viewer');
    $equal('Tax profile is readable by tenant viewer', $request('/tax/profile', actor: 'viewer', tenant: $alpha)['profile'], $profileInput);
    $equal('Tenant viewer cannot edit tax profile', $request('/tax/profile', actor: 'viewer', tenant: $alpha)['can_edit'], false);
    $request('/tax/profile', 403, 'PUT', $profileInput, 'viewer', $alpha);
    $register('reused-code', ['invitation_code' => $code], 422);
    $equal('Reused invitation rolls back account', (int)$db->query("SELECT COUNT(*) FROM users WHERE email = 'reused-code@example.test'")->fetchColumn(), 0);
    $editor = $register('editor', ['invitation_code' => $invite($alpha, 'user')]);
    $coowner = $register('coowner', ['invitation_code' => $invite($alpha, 'owner')]);
    $request("/tenants/$alpha/invitations", 201, 'POST', ['role' => 'viewer', 'sender_email' => 'coowner-sender@example.test'], 'coowner');
    $request("/tenants/$alpha/invitations", 422, 'POST', ['role' => 'admin']);
    $invitationsBeforeInvalidEmail = (int)$db->query("SELECT COUNT(*) FROM tenant_invitations WHERE tenant_id = $alpha")->fetchColumn();
    $request("/tenants/$alpha/invitations", 422, 'POST', ['role' => 'viewer', 'email' => "bad\r\n@example.test"]);
    $equal('Invalid invitation email creates no invitation', (int)$db->query("SELECT COUNT(*) FROM tenant_invitations WHERE tenant_id = $alpha")->fetchColumn(), $invitationsBeforeInvalidEmail);
    $request("/tenants/$alpha/invitations", 403, 'POST', ['role' => 'owner'], 'editor');
    $request("/tenants/$alpha/members/{$editor['id']}", 403, 'PUT', ['role' => 'owner'], 'editor');
    $request("/tenants/$alpha/members", 403, actor: 'editor');
    $request("/tenants/$alpha/invitations", 403, actor: 'viewer');
    $request("/tenants/$alpha/invitation-settings", 403, actor: 'editor');
    $request("/tenants/$alpha/invitations/$sentId", 403, actor: 'editor');
    $request('/properties', 403, 'POST', ['name' => 'User must not create'], 'editor', $alpha);
    $db->exec('UPDATE users SET can_create_properties = 1 WHERE id = ' . (int)$editor['id']);
    $request('/properties', 403, 'POST', ['name' => 'Legacy flag must not grant'], 'editor', $alpha);
    $request('/tenants/join', 422, 'POST', ['invitation_code' => 'bad'], 'bare');
    $request('/tenants/join', 201, 'POST', ['invitation_code' => $invite($alpha, 'user')], 'bare');
    $request('/tenants/join', 201, 'POST', ['invitation_code' => $invite($beta, 'viewer', 'foreign')], 'bare');
    $equal('Existing user can join independent tenants', count($request('/tenants', actor: 'bare')['tenants']), 2);
    $request("/tenants/$alpha/members/{$bare['id']}", 200, 'PUT', ['role' => 'owner']);
    $request("/tenants/$beta/members/{$bare['id']}", 200, 'PUT', ['role' => 'owner'], 'foreign');
    $equal('Different owners can promote one account in multiple tenants', array_column($request('/tenants', actor: 'bare')['tenants'], 'role'), ['owner', 'owner']);
    $request("/tenants/$alpha/invitations", 201, 'POST', ['role' => 'user', 'sender_email' => 'bare-sender@example.test'], 'bare');
    $request("/tenants/$beta/invitations", 201, 'POST', ['role' => 'user', 'sender_email' => 'bare-sender@example.test'], 'bare');
    $request("/tenants/$alpha/members/{$bare['id']}", 200, 'PUT', ['role' => 'user']);
    $request("/tenants/$beta/members/{$bare['id']}", 200, 'PUT', ['role' => 'viewer'], 'foreign');
    $duplicate = $invite($alpha, 'owner');
    $request('/tenants/join', 409, 'POST', ['invitation_code' => $duplicate], 'bare');
    $statement = $db->prepare('SELECT used_at FROM tenant_invitations WHERE token_hash = ?');
    $statement->execute([hash('sha256', $duplicate)]);
    $equal('Duplicate membership does not consume invitation', $statement->fetchColumn(), null);
    $statement->closeCursor();
    $equal('Invitation listing never discloses usable code', str_contains(json_encode($request("/tenants/$alpha/invitations")), $duplicate), false);
    $expired = $invite($alpha, 'viewer');
    $statement = $db->prepare("UPDATE tenant_invitations SET created_at = datetime('now', '-8 days') WHERE token_hash = ?");
    $statement->execute([hash('sha256', $expired)]);
    $expiredInvitation = $db->prepare('SELECT id FROM tenant_invitations WHERE token_hash = ?');
    $expiredInvitation->execute([hash('sha256', $expired)]);
    $expiredId = (int)$expiredInvitation->fetchColumn();
    $expiredInvitation->closeCursor();
    $listedInvitations = $request("/tenants/$alpha/invitations", actor: 'owner')['invitations'];
    $listedExpired = array_values(array_filter($listedInvitations, static fn(array $invitation): bool => (int)$invitation['id'] === $expiredId))[0];
    $equal('Invitation expires after seven days', $listedExpired['expired'], true);
    $request('/tenants/join', 422, 'POST', ['invitation_code' => $expired], 'admin');
    $revoked = $invite($alpha, 'viewer');
    $invitations = $request("/tenants/$alpha/invitations")['invitations'];
    $revokedId = $invitations[0]['id'];
    $request("/tenants/$alpha/invitations/$revokedId", 200, 'DELETE');
    $equal('Revoking invitation retains the record', (int)$db->query('SELECT COUNT(*) FROM tenant_invitations WHERE id = ' . (int)$revokedId)->fetchColumn(), 1);
    $register('revoked-code', ['invitation_code' => $revoked], 422);
    $equal('Revoked invitation creates no user', (int)$db->query("SELECT COUNT(*) FROM users WHERE email = 'revoked-code@example.test'")->fetchColumn(), 0);
    $db->prepare("UPDATE tenant_invitations SET revoked_at = datetime('now', '-31 days') WHERE id = ?")->execute([$revokedId]);
    $request("/tenants/$alpha/invitations", actor: 'owner');
    $equal('Revoked invitation is automatically deleted after 30 days', (int)$db->query('SELECT COUNT(*) FROM tenant_invitations WHERE id = ' . (int)$revokedId)->fetchColumn(), 0);

    $manuallyDeleted = $invite($alpha, 'viewer');
    $manualInvitation = $db->prepare('SELECT id FROM tenant_invitations WHERE token_hash = ?');
    $manualInvitation->execute([hash('sha256', $manuallyDeleted)]);
    $manualId = (int)$manualInvitation->fetchColumn();
    $manualInvitation->closeCursor();
    $request("/tenants/$alpha/invitations/$manualId", 403, 'DELETE', actor: 'foreign');
    $request("/tenants/$alpha/invitations/$manualId", 200, 'DELETE');
    $equal('Revoking invitation preserves its details', (int)$db->query('SELECT COUNT(*) FROM tenant_invitation_details WHERE invitation_id = ' . $manualId)->fetchColumn(), 1);
    $request("/tenants/$alpha/invitations/$manualId", 200, 'DELETE');
    $equal('Owner can delete revoked invitation', (int)$db->query('SELECT COUNT(*) FROM tenant_invitations WHERE id = ' . $manualId)->fetchColumn(), 0);
    $equal('Deleting invitation cascades to its details', (int)$db->query('SELECT COUNT(*) FROM tenant_invitation_details WHERE invitation_id = ' . $manualId)->fetchColumn(), 0);

    $transaction = ['property_id' => $propertyA, 'kind' => 'income', 'category' => 'Mieteinnahmen', 'amount' => 123, 'transaction_date' => '2026-03-01'];
    $transactionA = $request('/transactions', 201, 'POST', $transaction, 'editor')['id'];
    $transactionB = $request('/transactions', 201, 'POST', [...$transaction, 'property_id' => $propertyB, 'amount' => 9876], 'foreign')['id'];
    $loanInput = ['property_id' => $propertyA, 'bank' => 'ALPHA-BANK', 'principal' => 1000, 'interest_rate' => 2, 'repayment_rate' => 2, 'term_months' => 120, 'start_date' => '2026-01-01'];
    $loanA = $request('/loans', 201, 'POST', $loanInput)['id'];
    $request('/loans', 201, 'POST', [...$loanInput, 'property_id' => $propertyB, 'bank' => 'BETA-BANK'], 'foreign');
    $blockInput = ['property_id' => $propertyA, 'start_date' => '2026-05-01', 'end_date' => '2026-05-03', 'description' => 'ALPHA-BLOCK'];
    $blockA = $request('/calendar/blocks', 201, 'POST', $blockInput)['id'];
    $request('/calendar/blocks', 201, 'POST', [...$blockInput, 'property_id' => $propertyB, 'description' => 'BETA-BLOCK'], 'foreign');
    $tripInput = ['property_id' => $propertyA, 'trip_date' => '2026-03-01', 'purpose' => 'ALPHA-TRIP', 'distance_source' => 'manual', 'outbound_km' => 10, 'round_trip' => false, 'distance_note' => 'Odometer'];
    $request("/properties/$propertyA/travel-origin", 200, 'PUT', ['origin_address' => 'Alpha origin']);
    $request("/properties/$propertyB/travel-origin", 200, 'PUT', ['origin_address' => 'Beta origin'], 'foreign');
    $tripA = $request('/trips', 201, 'POST', $tripInput)['id'];
    $request('/trips', 201, 'POST', [...$tripInput, 'property_id' => $propertyB, 'purpose' => 'BETA-TRIP'], 'foreign');
    $recurring = ['property_id' => $propertyA, 'category' => 'Strom', 'description' => 'ALPHA-RECURRING', 'amount' => 10, 'interval_months' => 1, 'start_date' => '2026-01-01'];
    $request('/recurring-expenses', 201, 'POST', $recurring);
    $request('/recurring-expenses', 201, 'POST', [...$recurring, 'property_id' => $propertyB, 'description' => 'BETA-RECURRING'], 'foreign');
    $insertDocument = $db->prepare("INSERT INTO documents (user_id, property_id, document_type, storage_key, original_name, mime_type) VALUES (?, ?, 'Rechnung', ?, ?, 'application/pdf')");
    foreach ([[$owner['id'], $alpha, $propertyA, 'alpha.pdf'], [$foreign['id'], $beta, $propertyB, 'beta.pdf']] as [$userId, $tenantId, $propertyId, $filename]) {
        $storageKey = "tenant-$tenantId/property-$propertyId/$filename";
        $documentDirectory = $directory . '/documents/tenant-' . $tenantId . '/property-' . $propertyId;
        mkdir($documentDirectory, 0700, true);
        file_put_contents($documentDirectory . '/' . $filename, "%PDF-1.4\n$filename\n%%EOF\n");
        $insertDocument->execute([$userId, $propertyId, $storageKey, $filename]);
        if ($propertyId === $propertyA) $documentA = (int)$db->lastInsertId();
        else $documentB = (int)$db->lastInsertId();
    }
    $db->prepare('INSERT INTO document_file_hashes (document_id, property_id, content_hash) VALUES (?, ?, ?)')->execute([$documentA, $propertyA, hash('sha256', 'alpha.pdf')]);
    $db->prepare('INSERT INTO document_transactions (document_id, transaction_id) VALUES (?, ?)')->execute([$documentA, $transactionA]);

    $adminTenants = $request('/tenants', actor: 'admin')['tenants'];
    $equal('Platform admin can manage all tenants without membership', array_column($adminTenants, 'role'), [null, null]);
    $request("/tenants/$alpha/members", actor: 'admin');
    $request('/admin/users', actor: 'admin', tenant: $beta);
    $request("/tenants/$alpha", 200, 'PUT', ['name' => 'Alpha'], 'admin');
    $request("/tenants/$alpha/members/{$editor['id']}", 200, 'PUT', ['role' => 'user'], 'admin');
    $adminInvite = $invite($alpha, 'viewer', 'admin');
    $equal('Administrative actions never create owner membership', (int)$db->query('SELECT COUNT(*) FROM tenant_memberships WHERE user_id = ' . (int)$admin['id'])->fetchColumn(), 0);
    foreach (['/properties' => 'properties', '/transactions' => 'transactions', '/loans' => 'loans', '/bookings' => 'bookings', '/documents' => 'documents', '/recurring-expenses' => 'recurring_expenses', '/trips' => 'trips'] as $path => $key) {
        $equal("Admin without membership cannot list $key", $request($path, actor: 'admin')[$key], []);
        $request($path, 403, actor: 'admin', tenant: $alpha);
    }
    foreach (['/dashboard', '/tax/euer?year=2026', '/analytics?from=2026-01-01&to=2026-12-31', '/forecast', '/property-tax', '/export.csv', '/export.euer.csv?year=2026'] as $path) {
        $request($path, 403, actor: 'admin', tenant: $alpha);
        $equal("Admin aggregate $path does not expose property data", str_contains(json_encode($request($path, actor: 'admin', json: !str_starts_with($path, '/export'))), 'ALPHA-'), false);
    }
    $request("/calendar?property_id=$propertyA&year=2026&month=5", 403, actor: 'admin');
    $request("/properties/$propertyA/travel-origin", 403, actor: 'admin');
    $request("/documents/$documentA/download", 404, actor: 'admin', json: false);
    $request("/documents/$documentA", 404, 'DELETE', actor: 'admin');
    $request("/documents/$documentA/extract", 404, 'POST', [], 'admin');
    $request('/transactions', 403, 'POST', $transaction, 'admin');
    $request('/loans', 403, 'POST', $loanInput, 'admin');
    $request('/calendar/blocks', 403, 'POST', $blockInput, 'admin');
    $request('/trips', 403, 'POST', $tripInput, 'admin');
    $request('/recurring-expenses', 403, 'POST', $recurring, 'admin');
    $request('/properties', 403, 'POST', ['name' => 'Admin must not create'], 'admin', $alpha);
    $request("/properties/$propertyA", 403, 'PUT', ['name' => 'Admin must not edit'], 'admin');

    $request('/tenants/join', 201, 'POST', ['invitation_code' => $adminInvite], 'admin');
    $equal('Platform admin can additionally be Viewer', $request('/tenants', actor: 'admin')['tenants'][0]['role'], 'viewer');
    $equal('Admin Viewer is read-only', $request('/properties', actor: 'admin', tenant: $alpha)['properties'][0]['can_edit'], false);
    $equal('Admin Viewer can download documents', str_contains($request("/documents/$documentA/download", actor: 'admin', json: false), 'alpha.pdf'), true);
    $request('/transactions', 403, 'POST', $transaction, 'admin');
    $request('/loans', 403, 'POST', $loanInput, 'admin');
    $request('/properties', 403, 'POST', ['name' => 'Admin Viewer must not create'], 'admin', $alpha);
    $request("/documents/$documentA", 403, 'DELETE', actor: 'admin');
    $request("/tenants/$alpha/members/{$admin['id']}", 200, 'PUT', ['role' => 'user']);
    $equal('Admin Editor can edit existing properties', $request('/properties', actor: 'admin', tenant: $alpha)['properties'][0]['can_edit'], true);
    $adminTransaction = $request('/transactions', 201, 'POST', $transaction, 'admin')['id'];
    $db->prepare('DELETE FROM transactions WHERE id = ?')->execute([$adminTransaction]);
    $request('/properties', 403, 'POST', ['name' => 'Admin Editor must not create'], 'admin', $alpha);
    $request("/tenants/$alpha/members/{$admin['id']}", 200, 'PUT', ['role' => 'owner']);
    $adminProperty = $request('/properties', 201, 'POST', ['name' => 'Explicit admin Owner'], 'admin', $alpha)['id'];
    $db->prepare('DELETE FROM properties WHERE id = ?')->execute([$adminProperty]);
    $request('/properties', 403, actor: 'admin', tenant: $beta);
    $request('/tenants/join', 201, 'POST', ['invitation_code' => $invite($beta, 'viewer', 'foreign')], 'admin');
    $equal('Platform admin has independent data roles per tenant', array_column($request('/tenants', actor: 'admin')['tenants'], 'role'), ['owner', 'viewer']);
    $request('/transactions', 403, 'POST', [...$transaction, 'property_id' => $propertyB], 'admin');
    $request("/tenants/$alpha/members/{$admin['id']}", 200, 'DELETE');
    $request("/tenants/$beta/members/{$admin['id']}", 200, 'DELETE', actor: 'foreign');
    $equal('Removing data membership preserves platform administration', count($request('/tenants', actor: 'admin')['tenants']), 2);
    $equal('Removed admin membership immediately loses data', $request('/properties', actor: 'admin')['properties'], []);
    $request("/tenants/$alpha/members", actor: 'admin');

    $request('/transactions', 403, 'POST', $transaction, 'viewer');
    $request("/transactions/$transactionA", 403, 'DELETE', actor: 'viewer');
    $request("/properties/$propertyA", 403, 'PUT', ['name' => 'Viewer edit'], 'viewer');
    $request('/loans', 403, 'POST', $loanInput, 'viewer');
    $request("/loans/$loanA", 403, 'DELETE', actor: 'viewer');
    $request('/calendar/blocks', 403, 'POST', $blockInput, 'viewer');
    $request("/calendar/blocks/$blockA", 403, 'PUT', ['description' => 'Viewer edit'], 'viewer');
    $request('/trips', 403, 'POST', $tripInput, 'viewer');
    $request("/trips/$tripA", 403, 'DELETE', actor: 'viewer');
    $request("/documents/$documentA", 403, 'DELETE', actor: 'viewer');
    $request("/documents/$documentA/extract", 403, 'POST', [], 'viewer');
    $equal('Viewer properties explicitly read-only', $request('/properties', actor: 'viewer')['properties'][0]['can_edit'], false);
    $request('/tax/euer?year=2026', actor: 'viewer');
    $request('/dashboard', actor: 'viewer');
    $request('/analytics?from=2026-01-01&to=2026-12-31', actor: 'viewer');
    $request('/export.euer.csv?year=2026', actor: 'viewer', json: false);
    $equal('Viewer can download tenant document', str_contains($request("/documents/$documentA/download", actor: 'viewer', json: false), 'alpha.pdf'), true);

    foreach (['/properties' => 'properties', '/transactions?export=1' => 'transactions', '/documents' => 'documents', '/loans' => 'loans', '/recurring-expenses' => 'recurring_expenses', '/trips?year=2026' => 'trips'] as $path => $key) {
        $ownRows = $request($path)[$key];
        $equal("$path excludes another tenant", count($ownRows), 1);
        $equal("$path aggregates accessible memberships", count($request($path, actor: 'bare')[$key]), 2);
        $equal("$path respects selected tenant", count($request($path, actor: 'bare', tenant: $alpha)[$key]), 1);
        $selected = $request($path, actor: 'bare', tenant: $beta)[$key][0];
        $equal("$path selects correct tenant rows", (int)($selected['property_id'] ?? $selected['id']), $propertyB);
        $request($path, 403, tenant: $beta);
        $request($path, 403, tenant: 999999);
    }
    foreach (['/dashboard', '/tax/euer?year=2026', '/analytics?from=2026-01-01&to=2026-12-31', '/forecast'] as $path) {
        $result = json_encode($request($path));
        $equal("$path does not leak another tenant", str_contains($result, 'BETA-'), false);
        $request($path, 403, tenant: $beta);
        $request($path . (str_contains($path, '?') ? '&' : '?') . "property_id=$propertyB", 403);
    }
    $calendar = $request("/calendar?year=2026&month=5&property_id=$propertyA");
    $equal('Calendar excludes foreign blocks', str_contains(json_encode($calendar), 'BETA-BLOCK'), false);
    $request("/calendar?year=2026&month=5&property_id=$propertyB", 403);
    $request("/calendar?year=2026&month=5&property_id=$propertyB", 403, actor: 'bare', tenant: $alpha);
    $csv = $request('/export.euer.csv?year=2026', json: false);
    $equal('Export includes own property', str_contains($csv, 'ALPHA-SECRET'), true);
    $equal('Export excludes foreign property', str_contains($csv, 'BETA-SECRET'), false);
    $selectedCsv = $request('/export.euer.csv?year=2026', actor: 'bare', tenant: $alpha, json: false);
    $equal('Export honors selected tenant for multi-member user', str_contains($selectedCsv, 'BETA-SECRET'), false);
    $request('/export.euer.csv?year=2026', 403, tenant: $beta);
    $querySelected = $request("/properties?tenant_id=$alpha", actor: 'bare')['properties'];
    $equal('Query tenant selector scopes browser fetches', array_map('intval', array_column($querySelected, 'id')), [$propertyA]);
    $request("/properties?tenant_id=$beta", 403);
    $queryCsv = $request("/export.csv?tenant_id=$alpha", actor: 'bare', json: false);
    $equal('Query tenant selector scopes browser CSV links', str_contains($queryCsv, 'BETA-SECRET'), false);
    $request("/documents/$documentB/download?tenant_id=$alpha", 404, actor: 'bare', json: false);
    $equal('Query tenant selector permits own document link', str_contains($request("/documents/$documentA/download?tenant_id=$alpha", actor: 'bare', json: false), 'alpha.pdf'), true);
    $request("/documents/$documentB/download", 404, json: false);
    $request("/documents/$documentB/download", 404, actor: 'bare', tenant: $alpha, json: false);
    $request("/documents/$documentB", 404, 'DELETE');
    $request('/transactions', 403, 'POST', [...$transaction, 'property_id' => $propertyB]);
    $request('/transactions', 403, 'POST', [...$transaction, 'property_id' => $propertyB], 'bare', $alpha);
    $request("/properties/$propertyB", 403, 'PUT', ['name' => 'Cross-tenant edit']);
    $request('/properties', 422, tenant: 'not-an-id');
    $request('/properties', 422, tenant: '0');
    $request('/properties', 422, tenant: '-1');
    $db->prepare('INSERT INTO property_access (user_id, property_id, can_view, can_edit, granted_by) VALUES (?, ?, 1, 1, ?)')->execute([$bare['id'], $propertyB, $foreign['id']]);
    $request('/transactions', 403, 'POST', [...$transaction, 'property_id' => $propertyB], 'bare');
    $db->prepare('INSERT INTO property_access (user_id, property_id, can_view, can_edit, granted_by) VALUES (?, ?, 1, 1, ?)')->execute([$owner['id'], $propertyB, $foreign['id']]);
    $request('/transactions', 403, 'POST', [...$transaction, 'property_id' => $propertyB]);
    $equal('Legacy grants cannot make foreign properties visible', count($request('/properties')['properties']), 1);

    $request("/tenants/$alpha/members/{$editor['id']}", 200, 'PUT', ['role' => 'viewer']);
    $request('/transactions', 403, 'POST', $transaction, 'editor');
    $equal('Role changes take effect in existing session', $request('/tenants', actor: 'editor')['tenants'][0]['role'], 'viewer');
    $request("/tenants/$alpha/members/{$editor['id']}", 200, 'PUT', ['role' => 'user']);
    $request('/transactions', 201, 'POST', $transaction, 'editor');
    $request("/tenants/$alpha/members/{$editor['id']}", 200, 'DELETE');
    $equal('Member removal immediately removes visibility', $request('/properties', actor: 'editor')['properties'], []);
    $request('/transactions', 403, 'POST', $transaction, 'editor');
    $request("/tenants/$alpha/members/{$coowner['id']}", 200, 'DELETE');
    $request("/tenants/$alpha/members/{$owner['id']}", 409, 'DELETE');
    $request("/tenants/$alpha/members/{$owner['id']}", 409, 'PUT', ['role' => 'user']);
    $request("/tenants/$alpha", 200, 'PUT', ['name' => 'Alpha renamed']);
    $request("/tenants/$alpha", 403, 'PUT', ['name' => 'Alpha renamed', 'status' => 'suspended']);
    $request("/tenants/$alpha", 403, 'DELETE');
    $request("/admin/users/{$owner['id']}", 409, 'PUT', ['account_status' => 'disabled', 'role' => 'user'], 'admin');
    $request("/admin/users/{$admin['id']}", 422, 'PUT', ['account_status' => 'active', 'role' => 'user'], 'admin');
    $request("/admin/users/{$bare['id']}", 403, 'PUT', ['account_status' => 'active', 'role' => 'admin']);
    $request("/admin/users/{$bare['id']}", 200, 'PUT', ['account_status' => 'active', 'role' => 'admin'], 'admin');
    $equal('Admin promotion is effective in current session', $request('/session', actor: 'bare')['user']['role'], 'admin');
    $request('/admin/users', actor: 'bare');
    $equal('Admin promotion preserves Viewer data permissions', $request('/properties', actor: 'bare', tenant: $beta)['properties'][0]['can_edit'], false);
    $request('/transactions', 403, 'POST', [...$transaction, 'property_id' => $propertyB], 'bare');
    $request("/admin/users/{$admin['id']}", 200, 'PUT', ['account_status' => 'active', 'role' => 'user'], 'bare');
    $request('/admin/users', 403, actor: 'admin');
    $request("/admin/users/{$bare['id']}", 403, 'PUT', ['account_status' => 'active', 'role' => 'user'], 'admin');
    $request("/admin/users/{$admin['id']}", 200, 'PUT', ['account_status' => 'active', 'role' => 'admin'], 'bare');
    $request("/tenants/$alpha", 200, 'PUT', ['name' => 'Alpha renamed', 'status' => 'suspended'], 'admin');
    $equal('Suspension is visible in tenant list', $request('/tenants')['tenants'][0]['status'], 'suspended');
    foreach (['owner', 'viewer', 'admin'] as $actor) {
        $request('/properties', 403, actor: $actor, tenant: $alpha);
        $request('/transactions', 403, 'POST', $transaction, $actor);
        $request("/documents/$documentA/download", 404, actor: $actor, json: false);
        $rows = $request('/properties', actor: $actor)['properties'];
        $equal('Suspended properties are excluded from aggregate for ' . $actor, in_array($propertyA, array_map('intval', array_column($rows, 'id')), true), false);
    }
    $request('/tenants/join', 422, 'POST', ['invitation_code' => $duplicate], 'editor');
    $request("/tenants/$alpha/invitations", 403, 'POST', ['role' => 'viewer'], 'admin');
    $request("/tenants/$alpha", 200, 'PUT', ['name' => 'Alpha renamed', 'status' => 'active'], 'admin');
    $request('/transactions', 201, 'POST', $transaction);
    $request("/tenants/$alpha", 200, 'DELETE', actor: 'admin');
    foreach (['tenants' => "id = $alpha", 'tenant_memberships' => "tenant_id = $alpha", 'tenant_invitations' => "tenant_id = $alpha", 'properties' => "id = $propertyA", 'transactions' => "property_id = $propertyA", 'documents' => "property_id = $propertyA", 'document_file_hashes' => "property_id = $propertyA", 'document_transactions' => "document_id = $documentA", 'loans' => "property_id = $propertyA", 'calendar_blocks' => "property_id = $propertyA", 'property_trips' => "property_id = $propertyA", 'recurring_expenses' => "property_id = $propertyA"] as $table => $where) {
        $equal("Tenant deletion cascades $table", (int)$db->query("SELECT COUNT(*) FROM $table WHERE $where")->fetchColumn(), 0);
    }
    $equal('Tenant deletion removes physical documents', is_file($directory . "/documents/tenant-$alpha/property-$propertyA/alpha.pdf"), false);
    $equal('Tenant deletion preserves other document files', is_file($directory . "/documents/tenant-$beta/property-$propertyB/beta.pdf"), true);
    $equal('Tenant deletion preserves other property', (int)$db->query("SELECT COUNT(*) FROM properties WHERE id = $propertyB")->fetchColumn(), 1);
    $equal('Tenant deletion preserves user accounts', (int)$db->query('SELECT COUNT(*) FROM users WHERE id = ' . (int)$owner['id'])->fetchColumn(), 1);
    $equal('Deleted tenant disappears from membership list', $request('/tenants')['tenants'], []);
    $adminTenant = $request('/tenants', 201, 'POST', ['name' => 'Admin-created tenant'], 'admin')['id'];
    $equal('Admin becomes Owner only when explicitly creating their own tenant', $request('/tenants', actor: 'admin')['tenants'][0]['role'], 'owner');
    $request('/properties', 201, 'POST', ['name' => 'Admin-owned property'], 'admin', $adminTenant);
    $request("/tenants/$adminTenant", 200, 'DELETE', actor: 'admin');
    if ($statusFailures) throw new RuntimeException(implode("\n", $statusFailures));
    echo "$checks tenant API and populated migration regression checks passed.\n";
} catch (Throwable $error) {
    if (is_file($directory . '/server.log')) fwrite(STDERR, (string)file_get_contents($directory . '/server.log'));
    throw $error;
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db = null;
    $files = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory . '/documents', FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($files as $file) {
        $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
    }
    rmdir($directory . '/documents');
    $files = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($files as $file) {
        $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
    }
    rmdir($directory);
}
