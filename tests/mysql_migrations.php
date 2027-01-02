<?php
declare(strict_types=1);
require_once __DIR__ . '/../public/api/push_helpers.php';

$dsn = getenv('MYSQL_TEST_DSN');
if (!$dsn) {
    throw new RuntimeException('MYSQL_TEST_DSN is required for the isolated MySQL migration tests.');
}
$db = new PDO($dsn, getenv('MYSQL_TEST_USER'), getenv('MYSQL_TEST_PASSWORD'), [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$schema = 'fewo_migration_test_' . bin2hex(random_bytes(8));
$checks = 0;
$equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
    if ($actual !== $expected) {
        throw new RuntimeException($label . ': expected ' . json_encode($expected) . ', got ' . json_encode($actual));
    }
    $checks++;
};
$apply = static function (string $contents) use ($db): void {
    // Match both the production runner and the trusted inline PR runner.
    foreach (array_filter(array_map('trim', explode(';', $contents))) as $statement) {
        $db->exec($statement);
    }
};
$migration = (string)file_get_contents(__DIR__ . '/../database/migrations/010_google_login_emails.sql');
$db->exec("CREATE DATABASE `$schema` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
try {
    $db->exec("USE `$schema`");
    foreach ([[true, false], [false, false], [true, true], [false, true]] as [$oldIndex, $newIndex]) {
        $apply((string)file_get_contents(__DIR__ . '/../database/migrations/001_initial_schema.sql'));
        $apply((string)file_get_contents(__DIR__ . '/../database/migrations/003_oauth_accounts.sql'));
        $db->exec("INSERT INTO users (id, email, password_hash, name) VALUES (1, 'fixture@example.test', '', 'Fixture')");
        $db->exec("INSERT INTO oauth_accounts (user_id, provider, subject) VALUES (1, 'google', 'existing-subject')");
        if ($newIndex) {
            $db->exec('ALTER TABLE oauth_accounts ADD INDEX oauth_user_provider_idx (user_id, provider)');
        }
        if (!$oldIndex) {
            if (!$newIndex) {
                $db->exec('ALTER TABLE oauth_accounts ADD INDEX legacy_oauth_user_idx (user_id)');
            }
            $db->exec('ALTER TABLE oauth_accounts DROP INDEX oauth_user_provider_unique');
            $apply(explode(';', $migration)[0]);
            $db->exec("INSERT INTO google_login_emails (user_id, email) VALUES (1, 'google@example.test')");
        }
        if (!$oldIndex && !$newIndex) {
            try {
                $db->exec('ALTER TABLE oauth_accounts ADD INDEX oauth_user_provider_idx (user_id, provider), DROP INDEX oauth_user_provider_unique');
                throw new RuntimeException('Original migration unexpectedly succeeded without the old index.');
            } catch (PDOException $error) {
                $equal('original deployment failure reproduced', (int)$error->errorInfo[1], 1091);
            }
        }
        $originalAccount = $db->query('SELECT * FROM oauth_accounts')->fetchAll();
        for ($attempt = 0; $attempt < 2; $attempt++) {
            $apply($migration);
            $equal('existing OAuth account preserved', $db->query('SELECT * FROM oauth_accounts')->fetchAll(), $originalAccount);
            $indexes = $db->query("SELECT index_name, non_unique, column_name FROM information_schema.statistics
                WHERE table_schema = DATABASE() AND table_name = 'oauth_accounts' ORDER BY index_name, seq_in_index")->fetchAll();
            $equal('old unique index removed', in_array('oauth_user_provider_unique', array_column($indexes, 'INDEX_NAME'), true), false);
            $replacement = array_values(array_filter($indexes, static fn(array $index): bool => $index['INDEX_NAME'] === 'oauth_user_provider_idx'));
            $equal('replacement index columns', array_column($replacement, 'COLUMN_NAME'), ['user_id', 'provider']);
            $equal('replacement index is non-unique', array_map('intval', array_column($replacement, 'NON_UNIQUE')), [1, 1]);
            $equal('existing Google address preserved', $db->query('SELECT email FROM google_login_emails')->fetchAll(PDO::FETCH_COLUMN), $oldIndex ? [] : ['google@example.test']);
        }
        $db->exec("INSERT INTO oauth_accounts (user_id, provider, subject) VALUES (1, 'google', 'second-subject')");
        $equal('multiple Google accounts allowed', (int)$db->query('SELECT COUNT(*) FROM oauth_accounts')->fetchColumn(), 2);
        try {
            $db->exec("INSERT INTO oauth_accounts (user_id, provider, subject) VALUES (1, 'google', 'existing-subject')");
            throw new RuntimeException('Duplicate provider/subject was accepted.');
        } catch (PDOException $error) {
            $equal('provider/subject uniqueness retained', (int)$error->errorInfo[1], 1062);
        }
        $db->exec('DELETE FROM users WHERE id = 1');
        $equal('OAuth foreign key retained', (int)$db->query('SELECT COUNT(*) FROM oauth_accounts')->fetchColumn(), 0);
        $equal('Google address foreign key retained', (int)$db->query('SELECT COUNT(*) FROM google_login_emails')->fetchColumn(), 0);
        $db->exec('DROP TABLE google_login_emails, oauth_accounts, documents, bookings, loans, transactions, properties, users');
    }
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/001_initial_schema.sql'));
    $tracking = (string)file_get_contents(__DIR__ . '/../database/migrations/011_document_tracking.sql');
    $apply($tracking);
    $apply($tracking);
    $db->exec("INSERT INTO users (id, email, password_hash, name) VALUES (1, 'documents@example.test', '', 'Documents')");
    $db->exec("INSERT INTO properties (id, user_id, name) VALUES (1, 1, 'First'), (2, 1, 'Second')");
    $db->exec("INSERT INTO documents (id, user_id, property_id, document_type, storage_key, original_name, mime_type) VALUES
        (1, 1, 1, 'Rechnung', 'first.pdf', 'first.pdf', 'application/pdf'),
        (2, 1, 1, 'Rechnung', 'second.pdf', 'second.pdf', 'application/pdf'),
        (3, 1, 2, 'Rechnung', 'third.pdf', 'third.pdf', 'application/pdf')");
    $hash = hash('sha256', 'fixture');
    $db->exec("INSERT INTO document_file_hashes VALUES (1, 1, '$hash'), (3, 2, '$hash')");
    try {
        $db->exec("INSERT INTO document_file_hashes VALUES (2, 1, '$hash')");
        throw new RuntimeException('Duplicate content hash accepted.');
    } catch (PDOException $error) {
        $equal('Document content uniqueness per property', (int)$error->errorInfo[1], 1062);
    }
    $db->exec("INSERT INTO transactions (id, user_id, property_id, kind, category, amount, transaction_date) VALUES
        (1, 1, 1, 'expense', 'Strom', 42.5, '2026-11-01'), (2, 1, 1, 'income', 'Mieteinnahmen', 100, '2026-11-01')");
    $db->exec('INSERT INTO document_transactions VALUES (1, 1)');
    try {
        $db->exec('INSERT INTO document_transactions VALUES (1, 2)');
        throw new RuntimeException('Duplicate document booking accepted.');
    } catch (PDOException $error) {
        $equal('One confirmed booking per document', (int)$error->errorInfo[1], 1062);
    }
    $db->exec('DELETE FROM documents WHERE id = 1');
    $equal('Document deletion preserves MySQL transactions', (int)$db->query('SELECT COUNT(*) FROM transactions')->fetchColumn(), 2);
    $equal('Document deletion cascades hash', (int)$db->query('SELECT COUNT(*) FROM document_file_hashes WHERE document_id = 1')->fetchColumn(), 0);
    $equal('Document deletion cascades link', (int)$db->query('SELECT COUNT(*) FROM document_transactions')->fetchColumn(), 0);

    foreach (glob(__DIR__ . '/../database/migrations/*.sql') as $path) {
        if (str_ends_with($path, '.sqlite.sql')) continue;
        $number = (int)basename($path);
        if ($number >= 2 && $number <= 10) $apply((string)file_get_contents($path));
    }
    $db->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES
        (2, 'second-owner@example.test', '', 'Second owner', 'active'),
        (3, 'editor@example.test', '', 'Editor', 'active'),
        (4, 'viewer@example.test', '', 'Viewer', 'active'),
        (5, 'denied@example.test', '', 'Denied', 'active')");
    $db->exec("INSERT INTO properties (id, user_id, name) VALUES (3, 2, 'Other tenant')");
    $db->exec("INSERT INTO property_access (user_id, property_id, can_view, can_edit, granted_by) VALUES
        (1, 1, 1, 0, 1), (3, 1, 1, 0, 1), (3, 2, 1, 1, 1),
        (4, 1, 1, 0, 1), (4, 3, 1, 1, 2), (5, 1, 0, 1, 1)");
    $propertiesBefore = $db->query('SELECT * FROM properties ORDER BY id')->fetchAll();
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/012_tenants.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/023_tenant_tax_profiles.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/040_tax_export_history.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/024_tenant_invitation_settings.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/025_invitation_details.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/019_user_session_versions.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/029_audit_notifications.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/032_push_subscriptions.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/033_push_subscription_tenants.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/034_push_notification_queue.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/035_push_notification_deliveries.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/041_notification_preferences.sql'));
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/042_property_afa_start_date.sql'));
    $equal('MySQL properties schema stores AfA start date', (int)$db->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'afa_start_date'")->fetchColumn(), 1);
    $db->exec("INSERT INTO tenant_tax_profiles (tenant_id, client_name) VALUES (1, 'Tax profile fixture')");
    $equal('Tenant tax profile is stored per tenant', $db->query('SELECT client_name FROM tenant_tax_profiles WHERE tenant_id = 1')->fetchColumn(), 'Tax profile fixture');
    $db->exec("INSERT INTO tax_export_history (tenant_id, created_by, export_format, tax_year, property_id, property_name) VALUES (1, 1, 'pdf', 2026, 1, 'First')");
    $equal('Tax export history is stored under its tenant and scope', $db->query('SELECT export_format, tax_year, property_name FROM tax_export_history WHERE tenant_id = 1')->fetch(), ['export_format' => 'pdf', 'tax_year' => 2026, 'property_name' => 'First']);
    $db->exec("INSERT INTO tenant_invitation_settings (tenant_id, sender_email, email_template) VALUES (1, 'invite@example.test', 'Welcome {link}')");
    $equal('Tenant invitation sender and template are stored per tenant', $db->query('SELECT sender_email, email_template FROM tenant_invitation_settings WHERE tenant_id = 1')->fetch(), ['sender_email' => 'invite@example.test', 'email_template' => 'Welcome {link}']);
    $equal('User session version defaults to zero', (int)$db->query('SELECT session_version FROM users WHERE id = 1')->fetchColumn(), 0);
    $db->exec("INSERT INTO property_trips (user_id, property_id, trip_date, purpose, origin_address, destination_address, outbound_km, return_km, distance_source) VALUES (1, 1, '2026-01-30', 'Trip fixture', 'Origin', 'Destination', 10, 10, 'manual')");
    $tripId = (int)$db->lastInsertId();
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/013_trip_evidence.sql'));
    $equal('Trip migration defaults historic return date', $db->query("SELECT return_date FROM property_trip_returns WHERE trip_id = $tripId")->fetchColumn(), '2026-01-30');
    $db->exec("UPDATE property_trip_returns SET return_date = '2026-02-01' WHERE trip_id = $tripId");
    $apply((string)file_get_contents(__DIR__ . '/../database/migrations/013_trip_evidence.sql'));
    $equal('Trip migration retry preserves edited return date', $db->query("SELECT return_date FROM property_trip_returns WHERE trip_id = $tripId")->fetchColumn(), '2026-02-01');
    $propertiesAfter = $db->query('SELECT * FROM properties ORDER BY id')->fetchAll();
    $equal('MySQL upgrade leaves the AfA start date unset for legacy properties', array_column($propertiesAfter, 'afa_start_date'), [null, null, null]);
    foreach ($propertiesAfter as &$property) unset($property['tenant_id'], $property['afa_start_date']);
    unset($property);
    $equal('Tenant upgrade preserves complete MySQL property rows', $propertiesAfter, $propertiesBefore);
    $equal('Tenant upgrade groups properties by legacy owner', array_map('intval', $db->query('SELECT tenant_id FROM properties ORDER BY id')->fetchAll(PDO::FETCH_COLUMN)), [1, 1, 2]);
    $equal('Tenant upgrade creates tenants only for property owners', (int)$db->query('SELECT COUNT(*) FROM tenants')->fetchColumn(), 2);
    $equal('Tenant upgrade preserves owner despite self viewer grant', $db->query('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 1')->fetchColumn(), 'owner');
    $equal('Tenant upgrade takes highest legacy grant', $db->query('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 3')->fetchColumn(), 'user');
    $equal('Tenant upgrade preserves viewer', $db->query('SELECT role FROM tenant_memberships WHERE tenant_id = 1 AND user_id = 4')->fetchColumn(), 'viewer');
    $equal('Tenant upgrade preserves separate tenant role', $db->query('SELECT role FROM tenant_memberships WHERE tenant_id = 2 AND user_id = 4')->fetchColumn(), 'user');
    $equal('Tenant upgrade ignores grants without visibility', (int)$db->query('SELECT COUNT(*) FROM tenant_memberships WHERE user_id = 5')->fetchColumn(), 0);
    $db->exec("INSERT INTO property_trip_evidence (trip_id, document_id, evidence_type, evidence_date, description, amount) VALUES ($tripId, 2, 'receipt', '2026-01-31', 'Trip receipt', 12.34)");
    $equal('Trip evidence migration stores linked document', $db->query("SELECT original_name FROM property_trip_evidence e JOIN documents d ON d.id = e.document_id WHERE e.trip_id = $tripId")->fetchColumn(), 'second.pdf');
    foreach (["INSERT INTO properties (user_id, name) VALUES (1, 'No tenant')", 'UPDATE properties SET tenant_id = NULL WHERE id = 1'] as $sql) {
        try {
            $db->exec($sql);
            throw new RuntimeException('Nullable MySQL tenant_id accepted.');
        } catch (PDOException $error) {
            $equal('MySQL tenant_id is mandatory', in_array((int)$error->errorInfo[1], [1048, 1364], true), true);
        }
    }
    $codeHash = hash('sha256', 'one-time-code');
    $db->exec("INSERT INTO tenant_invitations (tenant_id, token_hash, role, created_by) VALUES (1, '$codeHash', 'viewer', 1)");
    $inviteId = (int)$db->lastInsertId();
    $db->prepare('INSERT INTO tenant_invitation_details (invitation_id, recipient_email, sender_email, email_template, tenant_name, link_base, encrypted_code) VALUES (?, ?, ?, ?, ?, ?, ?)')->execute([$inviteId, 'guest@example.test', 'owner@example.test', '{link}', 'Tenant', '/', 'ciphertext']);
    $db->exec("INSERT INTO audit_events (id, tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (99, 1, 1, 1, 'transaction', 1, 'created')");
    foreach (['phone', 'laptop'] as $device) {
        save_push_subscription($db, 3, 1, [
            'endpoint' => 'https://fcm.googleapis.com/fcm/send/' . $device,
            'p256dh' => 'fixture-public-key',
            'auth' => 'fixture-auth',
        ]);
    }
    $targets = pending_push_subscriptions($db, 1, 1, 99);
    $equal('MySQL delivery keeps distinct devices of one user', count($targets), 2);
    record_push_delivery($db, 99, (int)$targets[0]['id']);
    record_push_delivery($db, 99, (int)$targets[0]['id']);
    $equal('MySQL delivery receipts are idempotent', (int)$db->query('SELECT COUNT(*) FROM push_notification_deliveries')->fetchColumn(), 1);
    $equal('MySQL retry excludes only the successful device', array_column(pending_push_subscriptions($db, 1, 1, 99), 'id'), [$targets[1]['id']]);
    $db->exec("INSERT INTO push_notification_queue (event_id) VALUES (99)");
    $equal('Push outbox job references the committed audit event', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 99')->fetchColumn(), 1);
    $jobs = claim_push_notifications($db, 1, 99);
    $equal('MySQL queue claim succeeds with a schema-compatible lock token', [count($jobs), strlen($jobs[0]['lock_token'] ?? '')], [1, 32]);
    $equal('MySQL queue stores the complete lock token', $db->query('SELECT lock_token FROM push_notification_queue WHERE event_id = 99')->fetchColumn(), $jobs[0]['lock_token']);
    finish_push_notification($db, 99, $jobs[0]['lock_token'], true, (int)$jobs[0]['attempts']);
    $equal('MySQL queue completion removes the claimed job', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 99')->fetchColumn(), 0);
    $db->exec("INSERT INTO push_notification_queue (event_id) VALUES (99)");
    $db->exec("INSERT INTO notification_preferences (user_id, tenant_id, entity_type, push_enabled, email_enabled) VALUES (3, 1, 'document', 0, 1)");
    $db->exec('DELETE FROM tenants WHERE id = 1');
    $equal('MySQL tenant deletion cascades queued push job', (int)$db->query('SELECT COUNT(*) FROM push_notification_queue WHERE event_id = 99')->fetchColumn(), 0);
    $equal('MySQL tenant deletion cascades push delivery receipts', (int)$db->query('SELECT COUNT(*) FROM push_notification_deliveries')->fetchColumn(), 0);
    $equal('MySQL tenant deletion cascades notification preferences', (int)$db->query('SELECT COUNT(*) FROM notification_preferences WHERE tenant_id = 1')->fetchColumn(), 0);
    $equal('MySQL tenant deletion cascades invitation details', (int)$db->query('SELECT COUNT(*) FROM tenant_invitation_details')->fetchColumn(), 0);
    foreach (['properties' => 'tenant_id = 1', 'tenant_memberships' => 'tenant_id = 1', 'tenant_invitations' => 'tenant_id = 1', 'tenant_tax_profiles' => 'tenant_id = 1', 'tenant_invitation_settings' => 'tenant_id = 1', 'documents' => 'property_id IN (1, 2)', 'transactions' => 'property_id IN (1, 2)', 'document_file_hashes' => 'property_id IN (1, 2)'] as $table => $where) {
        $equal("MySQL tenant deletion cascades $table", (int)$db->query("SELECT COUNT(*) FROM $table WHERE $where")->fetchColumn(), 0);
    }
    $equal('MySQL tenant deletion cascades trip evidence', (int)$db->query('SELECT COUNT(*) FROM property_trip_evidence')->fetchColumn(), 0);
    $equal('MySQL tenant deletion cascades trip return dates', (int)$db->query('SELECT COUNT(*) FROM property_trip_returns')->fetchColumn(), 0);
    $equal('MySQL tenant deletion preserves foreign property', (int)$db->query('SELECT COUNT(*) FROM properties WHERE id = 3')->fetchColumn(), 1);
    $equal('MySQL tenant deletion preserves users', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn(), 5);
} finally {
    $db->exec("DROP DATABASE `$schema`");
}
fwrite(STDOUT, "$checks MySQL migration regression checks passed.\n");
