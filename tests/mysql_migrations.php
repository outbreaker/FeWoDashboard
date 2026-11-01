<?php
declare(strict_types=1);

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
} finally {
    $db->exec("DROP DATABASE `$schema`");
}
fwrite(STDOUT, "$checks MySQL migration regression checks passed.\n");
