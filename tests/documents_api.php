<?php
declare(strict_types=1);

$directory = sys_get_temp_dir() . '/fewo-documents-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
mkdir($directory . '/documents', 0700);
mkdir($directory . '/sessions', 0700);
file_put_contents($directory . '/config.php', '<?php return ["APP_STORAGE_PATH" => ' . var_export($directory, true) . '];');
$server = null;
$db = null;
$checks = 0;
try {
    $db = new PDO('sqlite:' . $directory . '/database.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $db->exec('PRAGMA foreign_keys = ON');
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        $db->exec((string)file_get_contents($migration));
    }
    $db->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES
        (1, 'fixture@example.test', '', 'Fixture', 'active'), (2, 'reader@example.test', '', 'Reader', 'active')");
    $db->exec("INSERT INTO tenants (id, name, created_by) VALUES (1, 'Shared', 1), (2, 'Unshared', 1), (3, 'Private', 2)");
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (1, 1, 'owner'), (2, 1, 'owner'), (3, 2, 'owner'), (1, 2, 'viewer')");
    $db->exec("INSERT INTO properties (id, user_id, tenant_id, name) VALUES (1, 1, 1, 'First'), (2, 1, 2, 'Second'), (3, 2, 3, 'Private')");
    ini_set('session.save_path', $directory . '/sessions');
    foreach (['documents-owner' => 1, 'documents-reader' => 2] as $session => $userId) {
        session_id($session);
        session_start();
        $_SESSION['user'] = ['id' => $userId];
        $_SESSION['csrf'] = 'fixture-csrf';
        session_write_close();
    }
    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    if ($socket === false) throw new RuntimeException($error);
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $server = proc_open(
        [PHP_BINARY, '-d', 'session.save_path=' . $directory, '-d', 'upload_tmp_dir=' . $directory, '-d', 'upload_max_filesize=11M', '-d', 'post_max_size=12M', '-S', $address, __DIR__ . '/../public/api/index.php'],
        [0 => ['pipe', 'r'], 1 => ['file', $directory . '/server.log', 'a'], 2 => ['file', $directory . '/server.log', 'a']],
        $pipes, null,
        array_merge(getenv(), ['DB_DRIVER' => 'sqlite', 'DB_DATABASE' => $directory . '/database.sqlite', 'APP_STORAGE_PATH' => '', 'FEWODASHBOARD_CONFIG' => $directory . '/config.php', 'XDEBUG_MODE' => 'off'])
    );
    if (!is_resource($server)) throw new RuntimeException('Could not start API server');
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
    if (!$ready) throw new RuntimeException('API server did not become ready');
    $lastHeaders = [];
    $request = static function (string $path, int $status = 200, string $method = 'GET', string $body = '', string $type = 'application/json', string $session = 'documents-owner', string $csrf = 'fixture-csrf', bool $json = true) use ($address, &$lastHeaders): mixed {
        $context = stream_context_create(['http' => [
            'header' => "Cookie: PHPSESSID=$session\r\nContent-Type: $type\r\nX-CSRF-Token: $csrf\r\n",
            'method' => $method, 'content' => $body, 'timeout' => 10, 'ignore_errors' => true,
        ]]);
        $response = file_get_contents('http://' . $address . '/api' . $path, false, $context);
        $headers = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : $http_response_header;
        $lastHeaders = $headers ?? [];
        if ($response === false || !str_contains($headers[0] ?? '', " $status ")) {
            throw new RuntimeException("Unexpected response for $path: " . ($headers[0] ?? 'none') . ' ' . $response);
        }
        return $json ? json_decode($response, true, 512, JSON_THROW_ON_ERROR) : $response;
    };
    $equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
        if ($actual !== $expected) throw new RuntimeException("$label: expected " . json_encode($expected) . ', got ' . json_encode($actual));
        $checks++;
    };
    $upload = static function (string $contents, string $name = 'invoice.pdf', int $property = 1, int $status = 201, string $session = 'documents-owner') use ($request): array {
        $boundary = 'fewo-' . bin2hex(random_bytes(12));
        $body = '';
        foreach (['property_id' => $property, 'document_type' => 'Rechnung'] as $key => $value) {
            $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"$key\"\r\n\r\n$value\r\n";
        }
        $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"$name\"\r\nContent-Type: application/octet-stream\r\n\r\n$contents\r\n--$boundary--\r\n";
        return $request('/documents', $status, 'POST', $body, 'multipart/form-data; boundary=' . $boundary, $session);
    };
    $pdf = "%PDF-1.4\nFixture invoice\n%%EOF\n";
    $document = $upload($pdf);
    $id = $document['id'];
    $key = $db->query("SELECT storage_key FROM documents WHERE id = $id")->fetchColumn();
    $equal('New upload is not duplicate', $document['duplicate'], false);
    $equal('Document upload creates a tenant audit event', (int)$db->query("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'document' AND entity_id = $id AND actor_user_id = 1")->fetchColumn(), 1);
    $equal('New file is stored in tenant/property directories', str_starts_with($key, 'tenant-1/property-1/'), true);
    $equal('Uploaded document can be downloaded', $request("/documents/$id/download", json: false), $pdf);
    $equal('Download stays attachment', (bool)preg_grep('/^Content-Disposition: attachment;/i', $lastHeaders), true);
    $equal('PDF preview returns the file inline', $request("/documents/$id/download?inline=1", json: false), $pdf);
    $equal('PDF preview is inline with nosniff', [(bool)preg_grep('/^Content-Disposition: inline;/i', $lastHeaders), (bool)preg_grep('/^X-Content-Type-Options: nosniff$/i', $lastHeaders)], [true, true]);
    $equal('No marker before booking', $request('/documents')['documents'][0]['transaction_kind'], null);
    $equal('Repeated and renamed upload returns existing ID', $upload($pdf, 'renamed.pdf', status: 200)['id'], $id);
    $equal('Only one file after duplicate upload', count(glob($directory . '/documents/tenant-1/property-1/*')), 1);
    $equal('Only one document after duplicate upload', count($request('/documents')['documents']), 1);
    $other = $upload($pdf, property: 2);
    $equal('Same content is allowed for another property', $other['id'] !== $id, true);
    $equal('Read-only user can list shared documents', count($request('/documents?property_id=1', session: 'documents-reader')['documents']), 1);
    $request("/documents/$id", 403, 'DELETE', session: 'documents-reader');
    $upload($pdf, status: 403, session: 'documents-reader');
    $request("/documents/{$other['id']}", 404, 'DELETE', session: 'documents-reader');
    $request("/documents/$id", 403, 'DELETE', csrf: 'invalid');
    $request("/documents/$id/extract", 403, 'POST', session: 'documents-reader');
    $transaction = ['property_id' => 1, 'document_id' => $id, 'kind' => 'expense', 'category' => 'Strom', 'amount' => 42.50, 'transaction_date' => '2026-11-01', 'description' => 'Stromrechnung'];
    $request('/transactions', 403, 'POST', json_encode($transaction), session: 'documents-reader');
    $request('/transactions', 404, 'POST', json_encode(array_merge($transaction, ['property_id' => 2])));
    $request('/transactions', 422, 'POST', json_encode(array_merge($transaction, ['document_id' => 'invalid'])));
    $db->exec("CREATE TRIGGER fail_document_link BEFORE INSERT ON document_transactions BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    $request('/transactions', 500, 'POST', json_encode($transaction));
    $equal('Failed document link rolls back transaction', (int)$db->query('SELECT COUNT(*) FROM transactions')->fetchColumn(), 0);
    $db->exec('DROP TRIGGER fail_document_link');
    $booking = $request('/transactions', 201, 'POST', json_encode($transaction));
    $listedDocument = $request('/documents?property_id=1', session: 'documents-reader')['documents'][0];
    $equal('Document details identify the uploader', $listedDocument['created_by_name'], 'Fixture');
    $equal('Linked document shows confirmed booking details', [$listedDocument['transaction_kind'], $listedDocument['transaction_category'], (float)$listedDocument['transaction_amount'], $listedDocument['document_date'], $listedDocument['description']], ['expense', 'Strom', 42.5, '2026-11-01', 'Stromrechnung']);
    $listedTransaction = $request('/transactions?property_id=1&year=2026&month=11', session: 'documents-reader')['transactions'][0];
    $equal('Transaction exposes linked document', [$listedTransaction['document_id'], $listedTransaction['document_name']], [$id, 'invoice.pdf']);
    $equal('Other tenants do not expose linked transactions', $request('/transactions?property_id=2&year=2026&month=11')['transactions'], []);
    $request('/transactions?property_id=2', 403, session: 'documents-reader');
    $request("/documents/$id/download?tenant_id=1", 200, session: 'documents-reader', json: false);
    $request("/documents/{$other['id']}/download", 404, session: 'documents-reader');
    $request("/documents/{$other['id']}/download?inline=1", 404, session: 'documents-reader');
    $request("/documents/$id/download?inline=0", json: false);
    $equal('inline=0 stays attachment', (bool)preg_grep('/^Content-Disposition: attachment;/i', $lastHeaders), true);
    $updated = array_merge($transaction, ['amount' => 50, 'transaction_date' => '2026-11-02', 'description' => 'Korrigiert']);
    $request("/transactions/{$booking['id']}", 200, 'PUT', json_encode($updated));
    $updatedDocument = $request('/documents?property_id=1')['documents'][0];
    $equal('Document reflects corrected booking details', [(float)$updatedDocument['transaction_amount'], $updatedDocument['document_date'], $updatedDocument['description']], [50.0, '2026-11-02', 'Korrigiert']);
    $report = $request('/tax/euer?property_id=1&year=2026', session: 'documents-reader');
    $equal('Tax report identifies linked document and transaction', [$report['entries'][0]['document_id'], $report['entries'][0]['transaction_id']], [$id, $booking['id']]);
    $equal('Different year does not include linked transaction', $request('/tax/euer?property_id=1&year=2025', session: 'documents-reader')['entries'], []);
    $request('/tax/euer?property_id=2&year=2026', 403, session: 'documents-reader');
    $equal('Repeated booking returns existing transaction', $request('/transactions', 200, 'POST', json_encode($transaction))['id'], $booking['id']);
    $equal('Repeated booking does not insert another transaction', (int)$db->query('SELECT COUNT(*) FROM transactions')->fetchColumn(), 1);
    $request('/transactions', 201, 'POST', json_encode(array_merge($transaction, ['property_id' => 2, 'document_id' => $other['id'], 'kind' => 'income'])));
    $equal('Income marker persists', $request('/documents?property_id=2')['documents'][0]['transaction_kind'], 'income');
    $request("/documents/$id", 200, 'DELETE');
    $equal('Deleted document file is removed', is_file($directory . '/documents/' . str_replace('/', DIRECTORY_SEPARATOR, $key)), false);
    $equal('Deletion preserves transactions', (int)$db->query('SELECT COUNT(*) FROM transactions')->fetchColumn(), 2);
    $equal('Deletion removes document links', (int)$db->query("SELECT COUNT(*) FROM document_transactions WHERE document_id = $id")->fetchColumn(), 0);
    $equal('Transaction has no document after deletion', $request('/transactions?property_id=1')['transactions'][0]['document_id'], null);
    $equal('Deletion removes document hash', (int)$db->query("SELECT COUNT(*) FROM document_file_hashes WHERE document_id = $id")->fetchColumn(), 0);
    $request("/documents/$id/download", 404);
    $request("/documents/$id", 404, 'DELETE');
    $request('/transactions', 404, 'POST', json_encode($transaction));
    $equal('Deleted content can be uploaded again', $upload($pdf)['id'] !== $id, true);

    $legacy = "%PDF-1.4\nLegacy invoice\n%%EOF\n";
    file_put_contents($directory . '/documents/legacy.pdf', $legacy);
    $db->exec("INSERT INTO documents (user_id, property_id, document_type, storage_key, original_name, mime_type) VALUES (1, 1, 'Rechnung', 'legacy.pdf', 'old.pdf', 'application/pdf')");
    $legacyId = (int)$db->lastInsertId();
    $equal('Legacy documents participate in duplicate detection', $upload($legacy, 'new-name.pdf', status: 200)['id'], $legacyId);
    unlink($directory . '/documents/legacy.pdf');
    $request("/documents/$legacyId", 200, 'DELETE');
    $equal('Missing legacy file does not prevent archive deletion', (int)$db->query("SELECT COUNT(*) FROM documents WHERE id = $legacyId")->fetchColumn(), 0);

    $upload('not a PDF', status: 422);
    $upload($pdf, 'invoice.exe', status: 422);
    $upload('', status: 422);
    $archive = new PharData($directory . '/office.zip');
    $archive['[Content_Types].xml'] = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';
    $archive['word/document.xml'] = '<document/>';
    unset($archive);
    $office = $upload((string)file_get_contents($directory . '/office.zip'), 'document.docx');
    $equal('Office ZIP MIME type is accepted', $office['duplicate'], false);
    $equal('Office download has canonical MIME type', $db->query('SELECT mime_type FROM documents WHERE id = ' . $office['id'])->fetchColumn(), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    $request("/documents/{$office['id']}/download?inline=1", json: false);
    $equal('Office preview request stays attachment', (bool)preg_grep('/^Content-Disposition: attachment;/i', $lastHeaders), true);
    $exactLimit = str_pad("%PDF-1.4\n", 10 * 1024 * 1024, 'x');
    $large = $upload($exactLimit);
    $equal('Exactly 10 MB is accepted', $large['duplicate'], false);
    $upload($exactLimit . 'x', status: 413);
    $upload(str_pad($pdf, 11 * 1024 * 1024 + 1, 'x'), status: 413);
    $upload(str_pad($pdf, 12 * 1024 * 1024 + 1, 'x'), status: 413);
    $db->exec("CREATE TRIGGER fail_document_insert BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    $beforeFiles = glob($directory . '/documents/tenant-1/property-1/*');
    $upload("%PDF-1.4\nDB failure\n", status: 500);
    $equal('Database failure cleans up uploaded file', glob($directory . '/documents/tenant-1/property-1/*'), $beforeFiles);
    $db->exec('DROP TRIGGER fail_document_insert');
    $db->exec("CREATE TRIGGER fail_document_delete BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    $request("/documents/{$large['id']}", 500, 'DELETE');
    $equal('Failed deletion restores original file', $request("/documents/{$large['id']}/download", json: false), $exactLimit);
    $equal('Failed deletion leaves no staged files', glob($directory . '/documents/tenant-1/property-1/*.deleting-*'), []);
    fwrite(STDOUT, "$checks document API regression checks passed.\n");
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
