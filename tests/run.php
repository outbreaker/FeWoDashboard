<?php
declare(strict_types=1);

putenv('DB_DRIVER=sqlite');
putenv('DB_DATABASE=:memory:');
require __DIR__ . '/../public/api/bootstrap.php';
require __DIR__ . '/../public/api/invoice_ocr.php';
require __DIR__ . '/../public/api/document_helpers.php';
require __DIR__ . '/../public/api/finance_helpers.php';
require __DIR__ . '/../public/api/tenant_helpers.php';
require __DIR__ . '/../public/api/registration_security.php';

$cases = [
    ['valid ISO date', valid_date('2026-10-30'), true],
    ['reject malformed date', valid_date('30.10.2026'), false],
    ['reject impossible date', valid_date('2026-02-30'), false],
    ['reject non-string date', valid_date(20261030), false],
    ['verification email greeting includes the registration name', verification_email_greeting('Ada Beispiel'), 'Hallo Ada Beispiel,'],
    ['verification email greeting strips line breaks from the name', verification_email_greeting("Ada\nBcc: attacker@example.test"), 'Hallo Ada Bcc: attacker@example.test,'],
    ['verification email greeting strips Unicode control characters', verification_email_greeting("Ada\u{0085}Beispiel"), 'Hallo Ada Beispiel,'],
];
putenv('INVITATION_ENCRYPTION_KEY=' . str_repeat('ab', 32));
$encryptedInvite = encrypt_invitation_code(str_repeat('1a', 32), 1, 2);
$cases[] = ['encrypted invitation can be recovered for its tenant and id', decrypt_invitation_code($encryptedInvite, 1, 2), str_repeat('1a', 32)];
$cases[] = ['encrypted invitation cannot be moved to another tenant', decrypt_invitation_code($encryptedInvite, 2, 2), null];
$cases[] = ['encrypted invitation cannot be moved to another invitation', decrypt_invitation_code($encryptedInvite, 1, 3), null];
$tamperedInvite = base64_decode($encryptedInvite, true);
$tamperedInvite[30] = chr(ord($tamperedInvite[30]) ^ 1);
$cases[] = ['tampered invitation ciphertext is rejected', decrypt_invitation_code(base64_encode($tamperedInvite), 1, 2), null];

$pdfPath = tempnam(sys_get_temp_dir(), 'fewodashboard-pdf-');
file_put_contents($pdfPath, "leading bytes\n%PDF-1.7\nInvoice");
$cases[] = ['PDF signature accepts non-canonical host MIME detection', document_upload_mime($pdfPath, 'pdf', 'application/octet-stream'), 'application/pdf'];
unlink($pdfPath);
$invalidPdfPath = tempnam(sys_get_temp_dir(), 'fewodashboard-invalid-pdf-');
file_put_contents($invalidPdfPath, 'not a PDF');
$cases[] = ['PDF extension alone does not accept a non-PDF file', document_upload_mime($invalidPdfPath, 'pdf', 'text/plain'), null];
unlink($invalidPdfPath);
$imagePath = tempnam(sys_get_temp_dir(), 'fewodashboard-image-');
file_put_contents($imagePath, 'not an image');
$cases[] = ['image MIME validation remains strict', document_upload_mime($imagePath, 'jpg', 'application/octet-stream'), null];
unlink($imagePath);

$configPath = tempnam(sys_get_temp_dir(), 'fewodashboard-config-');
file_put_contents($configPath, "<?php return ['GOOGLE_MAPS_API_KEY' => 'configured-test-key'];");
$process = proc_open(
    [PHP_BINARY, '-r', 'require ' . var_export(__DIR__ . '/../public/api/bootstrap.php', true) . '; echo getenv("GOOGLE_MAPS_API_KEY");'],
    [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
    $pipes,
    null,
    array_merge(getenv(), ['FEWODASHBOARD_CONFIG' => $configPath, 'GOOGLE_MAPS_API_KEY' => ''])
);
fclose($pipes[0]);
$configuredMapsKey = stream_get_contents($pipes[1]);
fclose($pipes[1]);
fclose($pipes[2]);
proc_close($process);
unlink($configPath);
$cases[] = ['empty Maps key environment falls back to protected config', $configuredMapsKey, 'configured-test-key'];

$migrationDatabasePath = tempnam(sys_get_temp_dir(), 'fewodashboard-migrations-');
$migrationConfigPath = tempnam(sys_get_temp_dir(), 'fewodashboard-config-');
file_put_contents($migrationConfigPath, "<?php return ['DB_DRIVER' => 'sqlite', 'DB_DATABASE' => " . var_export($migrationDatabasePath, true) . "];");
$migrationEnvironment = array_merge(getenv(), [
    'FEWODASHBOARD_CONFIG' => $migrationConfigPath,
    'DB_DRIVER' => '',
    'DB_DATABASE' => '',
]);
$process = proc_open(
    [PHP_BINARY, __DIR__ . '/../database/migrate.php'],
    [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
    $pipes,
    null,
    $migrationEnvironment
);
fclose($pipes[0]);
stream_get_contents($pipes[1]);
fclose($pipes[1]);
$migrationError = stream_get_contents($pipes[2]);
fclose($pipes[2]);
$migrationExitCode = proc_close($process);
$cases[] = ['migrator honors SQLite driver from protected config', $migrationExitCode, 0];
if ($migrationExitCode === 0) {
    $migrationDb = new PDO('sqlite:' . $migrationDatabasePath);
    $appliedMigrations = (int)$migrationDb->query('SELECT COUNT(*) FROM schema_migrations')->fetchColumn();
    $sqliteMigrationCount = count(glob(__DIR__ . '/../database/migrations/*.sqlite.sql') ?: []);
    $cases[] = ['migrator applies the SQLite migration set from protected config', $appliedMigrations, $sqliteMigrationCount];
    $seedProcess = proc_open(
        [PHP_BINARY, __DIR__ . '/../database/seed_demo.php'],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $seedPipes,
        null,
        $migrationEnvironment
    );
    fclose($seedPipes[0]);
    stream_get_contents($seedPipes[1]);
    fclose($seedPipes[1]);
    $seedError = stream_get_contents($seedPipes[2]);
    fclose($seedPipes[2]);
    $seedExitCode = proc_close($seedProcess);
    $cases[] = ['demo seed succeeds on a migrated database', $seedExitCode, 0];
    if ($seedExitCode === 0) {
        $demo = $migrationDb->query("SELECT account_status, email_verified_at FROM users WHERE email = 'demo@fewodashboard.local'")->fetch(PDO::FETCH_ASSOC);
        $cases[] = ['seeded demo account is active and email-verified', is_array($demo) && $demo['account_status'] === 'active' && $demo['email_verified_at'] !== null, true];
    } else {
        $cases[] = ['demo seed error output is empty after successful run', $seedError, ''];
    }
} else {
    $cases[] = ['migration config error output is empty after successful run', $migrationError, ''];
}
unlink($migrationConfigPath);
unlink($migrationDatabasePath);

$configPath = tempnam(sys_get_temp_dir(), 'fewodashboard-config-');
file_put_contents($configPath, "<?php return ['APP_STORAGE_PATH' => application_root() . '/storage'];");
foreach (['' => dirname(__DIR__) . '/public/storage', '/configured/override' => '/configured/override'] as $environmentPath => $expectedPath) {
    $process = proc_open(
        [PHP_BINARY, '-r', 'require ' . var_export(__DIR__ . '/../public/api/bootstrap.php', true) . '; echo getenv("APP_STORAGE_PATH");'],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes,
        null,
        array_merge(getenv(), ['FEWODASHBOARD_CONFIG' => $configPath, 'APP_STORAGE_PATH' => $environmentPath])
    );
    fclose($pipes[0]);
    $storagePath = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    proc_close($process);
    $cases[] = ['production storage uses application root unless overridden', $storagePath, $expectedPath];
}
unlink($configPath);

$loan = build_loan_schedule(['principal' => '120000', 'interest_rate' => '3', 'repayment_rate' => '2', 'term_months' => 120, 'monthly_payment' => null, 'start_date' => '2026-01-01', 'extra_payments' => []]);
$cases[] = ['loan monthly payment', $loan['monthly_payment'], 500.0];
$cases[] = ['loan first schedule month', $loan['schedule'][0]['date'], '2026-01-01'];
$pendingLoan = build_loan_schedule(['principal' => '120000', 'interest_rate' => '3', 'repayment_rate' => '2', 'term_months' => 120, 'monthly_payment' => null, 'start_date' => null, 'extra_payments' => []]);
$cases[] = ['loan without repayment start has no schedule', $pendingLoan['schedule'], []];
$cases[] = ['loan without repayment start retains its balance', $pendingLoan['remaining_balance'], 120000.0];
$cases[] = ['loan input accepts an unset repayment start', loan_input_values(['bank' => 'Test', 'principal' => 1000, 'interest_rate' => 2, 'repayment_rate' => 2, 'term_months' => 120])['start_date'], null];
$fixedTermLoan = loan_input_values(['bank' => 'Test', 'principal' => 100000, 'interest_rate' => 12, 'monthly_payment' => 1001, 'term_months' => 120]);
$cases[] = ['fixed-payment loan may retain balance for refinancing at maturity', $fixedTermLoan['term_months'], 120];
$fixedSchedule = build_loan_schedule([...$fixedTermLoan, 'start_date' => '2026-01-01', 'extra_payments' => []]);
$cases[] = ['fixed-payment schedule ends at its configured maturity', count($fixedSchedule['schedule']), 120];
$cases[] = ['fixed-payment schedule reports balance due at maturity', $fixedSchedule['remaining_balance'] > 0, true];
$closedLoan = build_loan_schedule(['principal' => '120000', 'interest_rate' => '3', 'repayment_rate' => '2', 'term_months' => 120, 'monthly_payment' => null, 'start_date' => '2026-01-01', 'closed_on' => '2026-03-15', 'extra_payments' => []]);
$cases[] = ['closed loan schedule ends in closure month', substr(end($closedLoan['schedule'])['date'], 0, 7), '2026-03'];

$invoice = parse_invoice_text("Rechnung vom 15.03.2026\nNetto 1.000,00 EUR\nMwSt 19% 190,00\nGesamtbetrag: 1.190,00 €");
$cases[] = ['invoice total parsed', $invoice['amount'], 1190.0];
$cases[] = ['invoice date parsed', $invoice['date'], '2026-03-15'];
$cases[] = ['invoice english amount', parse_invoice_amount('1,234.56'), 1234.56];
$cases[] = ['invoice integer thousands', parse_invoice_amount('1.234'), 1234.0];

$db = database();
$sqliteSchema = file_get_contents(__DIR__ . '/../database/migrations/001_initial_schema.sqlite.sql');
$db->exec($sqliteSchema);
foreach (['002_extended_features.sqlite.sql', '003_oauth_accounts.sqlite.sql', '004_calendar_blocks.sqlite.sql', '005_user_property_access.sqlite.sql', '006_recurring_expenses.sqlite.sql', '007_loan_monthly_payment.sqlite.sql', '008_app_settings.sqlite.sql', '009_trips_and_own_use.sqlite.sql', '010_google_login_emails.sqlite.sql', '011_document_tracking.sqlite.sql', '012_tenants.sqlite.sql', '013_trip_evidence.sqlite.sql', '014_loan_closures.sqlite.sql', '015_custom_recurring_expense_intervals.sqlite.sql', '016_weekly_recurring_expenses.sqlite.sql', '017_trip_route_provider.sqlite.sql', '018_user_avatars.sqlite.sql', '019_user_session_versions.sqlite.sql', '020_registration_acknowledgements.sqlite.sql', '021_registration_settings.sqlite.sql', '022_property_building_price.sqlite.sql', '023_tenant_tax_profiles.sqlite.sql', '024_tenant_invitation_settings.sqlite.sql', '025_invitation_details.sqlite.sql', '026_invitation_email_headers.sqlite.sql', '027_invitation_default_subject.sqlite.sql', '028_loan_optional_start_date.sqlite.sql', '029_audit_notifications.sqlite.sql', '029_transaction_labels.sqlite.sql', '030_notification_deletion.sqlite.sql', '032_push_subscriptions.sqlite.sql'] as $migration) {
    $db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/' . $migration));
}
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/031_transaction_labels.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/033_push_subscription_tenants.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/034_push_notification_queue.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/035_push_notification_deliveries.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/036_registration_security.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/037_user_tokens.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/040_tax_export_history.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/041_notification_preferences.sqlite.sql'));
$db->exec((string)file_get_contents(__DIR__ . '/../database/migrations/042_property_afa_start_date.sqlite.sql'));
foreach (['bookings', 'documents', 'loan_extra_payments', 'property_tax_settings', 'password_reset_tokens', 'oauth_accounts', 'property_access', 'admin_bootstrap_lock', 'recurring_expenses', 'app_settings', 'property_travel_origins', 'property_trips', 'property_trip_returns', 'property_trip_evidence', 'google_login_emails', 'tenants', 'tenant_memberships', 'tenant_invitations', 'tenant_tax_profiles', 'tenant_invitation_settings', 'tax_export_history', 'notification_preferences', 'audit_events', 'audit_event_reads', 'email_verification_tokens', 'registration_security_events', 'user_tokens'] as $tableName) {
    $table = $db->prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?");
    $table->execute([$tableName]);
    $cases[] = ["SQLite schema includes {$tableName}", (int)$table->fetchColumn(), 1];
}
$cases[] = ['SQLite schema includes normalized transaction labels', (int)$db->query("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'transaction_labels'")->fetchColumn(), 1];
$cases[] = ['SQLite schema includes tenant-scoped push subscriptions', (int)$db->query("SELECT COUNT(*) FROM pragma_table_info('push_subscriptions') WHERE name = 'tenant_id'")->fetchColumn(), 1];
$cases[] = ['SQLite schema includes per-device push delivery receipts', (int)$db->query("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'push_notification_deliveries'")->fetchColumn(), 1];
$labelForeignKeys = $db->query("PRAGMA foreign_key_list('transaction_labels')")->fetchAll(PDO::FETCH_ASSOC);
$cases[] = ['Transaction labels cascade on transaction deletion', [$labelForeignKeys[0]['table'], $labelForeignKeys[0]['on_delete']], ['transactions', 'CASCADE']];
$monthlyPaymentColumn = $db->query("PRAGMA table_info('loans')");
$loanColumns = array_column($monthlyPaymentColumn->fetchAll(PDO::FETCH_ASSOC), 'name');
$cases[] = ['SQLite loans schema supports fixed monthly payments', in_array('monthly_payment', $loanColumns, true), true];
$transactionColumns = array_column($db->query("PRAGMA table_info('transactions')")->fetchAll(PDO::FETCH_ASSOC), 'name');
$cases[] = ['SQLite transactions schema supports optional labels', in_array('label', $transactionColumns, true), true];
$propertyColumns = array_column($db->query("PRAGMA table_info('properties')")->fetchAll(PDO::FETCH_ASSOC), 'name');
$cases[] = ['SQLite properties schema stores exact building price', in_array('building_price', $propertyColumns, true), true];
$cases[] = ['SQLite properties schema stores AfA start date', in_array('afa_start_date', $propertyColumns, true), true];
$userColumns = array_column($db->query("PRAGMA table_info('users')")->fetchAll(PDO::FETCH_ASSOC), 'name');
$cases[] = ['SQLite users schema stores privacy acknowledgement time', in_array('privacy_policy_accepted_at', $userColumns, true), true];
$cases[] = ['SQLite users schema stores usage notice acknowledgement time', in_array('usage_notice_accepted_at', $userColumns, true), true];
$cases[] = ['SQLite users schema stores email verification time', in_array('email_verified_at', $userColumns, true), true];

putenv('TURNSTILE_SECRET_KEY=test-secret');
$captchaResult = verify_registration_captcha('captcha-test', static fn(string $secret, string $token, string $ip): array => ['success' => $secret === 'test-secret' && $token === 'captcha-test']);
$cases[] = ['Turnstile verification accepts a valid provider response', $captchaResult, true];
$cases[] = ['Turnstile verification rejects an invalid provider response', verify_registration_captcha('captcha-test', static fn(): array => ['success' => false]), false];
$safePassword = 'safe test password';
$safeHash = strtoupper(sha1($safePassword));
$cases[] = ['HIBP range lookup rejects a compromised password', password_breach_count($safePassword, static fn(string $prefix): string => substr($safeHash, 5) . ':9'), 9];
$cases[] = ['HIBP range lookup allows a password absent from its range', password_breach_count($safePassword, static fn(string $prefix): string => str_repeat('0', 35) . ':0'), 0];
$cases[] = ['HIBP range lookup fails closed on an empty response', password_breach_count($safePassword, static fn(string $prefix): string => ''), null];
$cases[] = ['HIBP range lookup fails closed on a malformed response', password_breach_count($safePassword, static fn(string $prefix): string => 'untrusted response'), null];
$cases[] = ['Registration rate limiter allows first five attempts', array_map(static fn(int $attempt): bool => registration_attempt_allowed($db, str_repeat('a', 64)), range(1, 5)), array_fill(0, 5, true)];
$cases[] = ['Registration rate limiter rejects sixth attempt', registration_attempt_allowed($db, str_repeat('a', 64)), false];
$db->prepare("INSERT INTO users (email, password_hash, name, role, account_status, can_create_properties, email_verified_at) VALUES (?, ?, ?, 'user', 'active', 0, CURRENT_TIMESTAMP)")
    ->execute(['verified@example.test', '', 'Verified']);
$db->prepare("INSERT INTO users (email, password_hash, name, role, account_status, can_create_properties, created_at) VALUES (?, ?, ?, 'user', 'pending', 0, ?)")
    ->execute(['expired-pending@example.test', '', 'Expired', date('Y-m-d H:i:s', time() - 8 * 86400)]);
$cases[] = ['Expired unverified accounts are cleaned up', cleanup_unverified_accounts($db), 1];
$cases[] = ['Verified users are not removed by pending-account cleanup', (int)$db->query("SELECT COUNT(*) FROM users WHERE email = 'verified@example.test'")->fetchColumn(), 1];

$cases[] = ['default gemini model', configured_gemini_model($db), 'gemini-3.8-flash'];
$cases[] = ['registration enabled by default', $db->query("SELECT setting_value FROM app_settings WHERE setting_key = 'registration_enabled'")->fetchColumn(), '1'];
$db->exec("INSERT INTO app_settings (setting_key, setting_value) VALUES ('gemini_model', 'gemini-test')");
$cases[] = ['stored gemini model', configured_gemini_model($db), 'gemini-test'];

$failed = 0;
foreach ($cases as [$name, $actual, $expected]) {
    if ($actual !== $expected) {
        fwrite(STDERR, "FAIL: {$name}\n");
        $failed++;
    }
}

if ($failed > 0) {
    exit(1);
}

fwrite(STDOUT, count($cases) . " validation tests passed.\n");
