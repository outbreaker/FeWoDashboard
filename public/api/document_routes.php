<?php
declare(strict_types=1);

function handle_document_routes(string $path, string $method, PDO $db, array $user, int $userId, string $visiblePropertySql, callable $queryInt, array $post, array $files, array $server): void
{
    if ($path === '/documents' && $method === 'GET') {
        $propertyId = $queryInt('property_id') ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT d.id, d.property_id, d.document_type,
            COALESCE(NULLIF(d.description, ''), t.description, '') AS description,
            COALESCE(d.document_date, t.transaction_date) AS document_date,
            d.original_name, d.mime_type, d.created_at,
            u.name AS created_by_name, u.avatar_key AS created_by_avatar_key,
            t.kind AS transaction_kind, t.category AS transaction_category, t.amount AS transaction_amount
            FROM documents d JOIN users u ON u.id = d.user_id
            LEFT JOIN document_transactions dt ON dt.document_id = d.id
            LEFT JOIN transactions t ON t.id = dt.transaction_id AND t.property_id = d.property_id
            WHERE d.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND d.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY d.created_at DESC';
        $statement = $db->prepare($query);
        $statement->execute($params);
        respond(['documents' => $statement->fetchAll()]);
    }
    if ($path === '/documents' && $method === 'POST') {
        if (empty($post) && empty($files) && (int)($server['CONTENT_LENGTH'] ?? 0) > 0) {
            respond(['error' => 'Der Upload überschreitet das Serverlimit (post_max_size). Bitte eine kleinere Datei wählen oder das PHP-Uploadlimit erhöhen.'], 413);
        }
        $propertyId = filter_var($post['property_id'] ?? null, FILTER_VALIDATE_INT);
        $type = trim((string)($post['document_type'] ?? ''));
        $description = trim((string)($post['description'] ?? ''));
        $documentDate = $post['document_date'] ?? '';
        $upload = $files['file'] ?? null;
        $uploadError = is_array($upload) ? ($upload['error'] ?? UPLOAD_ERR_NO_FILE) : UPLOAD_ERR_NO_FILE;
        if (in_array($uploadError, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            respond(['error' => 'Die Datei überschreitet das Uploadlimit (max. 10 MB; gegebenenfalls niedrigeres PHP-Serverlimit).'], 413);
        }
        if ($uploadError === UPLOAD_ERR_PARTIAL) {
            respond(['error' => 'Die Datei wurde nur teilweise übertragen. Bitte erneut hochladen.'], 422);
        }
        if (in_array($uploadError, [UPLOAD_ERR_NO_TMP_DIR, UPLOAD_ERR_CANT_WRITE, UPLOAD_ERR_EXTENSION], true)) {
            error_log('Document upload failed with PHP upload error ' . $uploadError);
            respond(['error' => 'Der Server konnte den Upload nicht speichern. Bitte den Betreiber kontaktieren.'], 500);
        }
        if (!$propertyId || $type === '' || mb_strlen($type) > 80 || mb_strlen($description) > 500
            || ($documentDate !== '' && !valid_date($documentDate)) || !is_array($upload)
            || $uploadError !== UPLOAD_ERR_OK || (int)$upload['size'] <= 0) {
            respond(['error' => 'Bitte prüfen Sie Ferienwohnung, Angaben und Datei (max. 10 MB).'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ((int)$upload['size'] > 10 * 1024 * 1024) {
            respond(['error' => 'Die Datei ist zu groß. Erlaubt sind maximal 10 MB.'], 413);
        }
        $extension = strtolower(pathinfo((string)$upload['name'], PATHINFO_EXTENSION));
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file((string)$upload['tmp_name']);
        $uploadMime = document_upload_mime((string)$upload['tmp_name'], $extension, $mime);
        if ($uploadMime === null) {
            respond(['error' => 'Erlaubt sind PDF, JPG, PNG, XLSX und DOCX.'], 422);
        }
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $documentsDirectory = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents';
        $tenantQuery = $db->prepare('SELECT tenant_id FROM properties WHERE id = ?');
        $tenantQuery->execute([$propertyId]);
        $tenantId = (int)$tenantQuery->fetchColumn();
        $directory = $documentsDirectory . DIRECTORY_SEPARATOR . 'tenant-' . $tenantId . DIRECTORY_SEPARATOR . 'property-' . $propertyId;
        if (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
            respond(['error' => 'Dokumentenspeicher ist nicht verfügbar.'], 500);
        }
        chmod($directory, 0700);
        $key = 'tenant-' . $tenantId . '/property-' . $propertyId . '/' . bin2hex(random_bytes(24)) . '.' . $extension;
        $file = $documentsDirectory . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $key);
        $hash = hash_file('sha256', (string)$upload['tmp_name']);
        if ($hash === false) {
            throw new RuntimeException('Could not hash uploaded document');
        }
        $db->beginTransaction();
        try {
            // Serialize uploads for a property, including legacy documents without a stored hash.
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $propertyLock = $db->prepare('SELECT id FROM properties WHERE id = ?' . $lock);
            $propertyLock->execute([$propertyId]);
            $existing = $db->prepare('SELECT d.id, d.storage_key, h.content_hash FROM documents d LEFT JOIN document_file_hashes h ON h.document_id = d.id WHERE d.property_id = ? AND (h.content_hash = ? OR h.content_hash IS NULL)');
            $existing->execute([$propertyId, $hash]);
            foreach ($existing->fetchAll() as $document) {
                $oldFile = $documentsDirectory . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $document['storage_key']);
                if ($document['content_hash'] === $hash || (is_file($oldFile) && hash_file('sha256', $oldFile) === $hash)) {
                    $db->commit();
                    respond(['id' => (int)$document['id'], 'duplicate' => true]);
                }
            }
            if (!move_uploaded_file((string)$upload['tmp_name'], $file) || !chmod($file, 0600)) {
                throw new RuntimeException('Could not store uploaded document');
            }
            $insert = $db->prepare('INSERT INTO documents (user_id, property_id, document_type, description, document_date, storage_key, original_name, mime_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            $insert->execute([$userId, $propertyId, $type, $description, $documentDate ?: null, $key, basename((string)$upload['name']), $uploadMime]);
            $documentId = (int)$db->lastInsertId();
            $insertHash = $db->prepare('INSERT INTO document_file_hashes (document_id, property_id, content_hash) VALUES (?, ?, ?)');
            $insertHash->execute([$documentId, $propertyId, $hash]);
            $pushEventId = record_audit_event($db, $userId, (int)$propertyId, 'document', $documentId, 'created');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if (is_file($file) && !unlink($file)) {
                error_log('Could not remove failed document upload: ' . $key);
            }
            throw $error;
        }
        schedule_push_notification_delivery($db, $pushEventId);
        schedule_notification_email_delivery();
        respond(['id' => $documentId, 'duplicate' => false], 201);
    }

    if (preg_match('#^/documents/(\d+)$#', $path, $matches) === 1 && $method === 'DELETE') {
        $db->beginTransaction();
        $file = null;
        $removedFile = null;
        try {
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $statement = $db->query("SELECT property_id, storage_key FROM documents WHERE id = " . (int)$matches[1] . " AND property_id IN ({$visiblePropertySql})" . $lock);
            $document = $statement->fetch();
            if (!$document) {
                $db->rollBack();
                respond(['error' => 'Dokument nicht gefunden.'], 404);
            }
            require_property_access($db, $user, (int)$document['property_id'], 'edit');
            $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
            $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR . $document['storage_key'];
            if (is_file($file)) {
                $removedFile = $file . '.deleting-' . bin2hex(random_bytes(8));
                if (!rename($file, $removedFile)) {
                    throw new RuntimeException('Could not stage document deletion');
                }
            }
            $delete = $db->prepare('DELETE FROM documents WHERE id = ?');
            $delete->execute([(int)$matches[1]]);
            $pushEventId = record_audit_event($db, $userId, (int)$document['property_id'], 'document', (int)$matches[1], 'deleted');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if ($removedFile !== null && is_file($removedFile) && !rename($removedFile, $file)) {
                error_log('Could not restore document after failed deletion');
            }
            throw $error;
        }
        schedule_push_notification_delivery($db, $pushEventId);
        schedule_notification_email_delivery();
        if ($removedFile !== null && !unlink($removedFile)) {
            error_log('Could not remove staged document file: ' . $removedFile);
            respond(['error' => 'Der Archiveintrag wurde gelöscht, die Datei konnte jedoch nicht entfernt werden. Bitte den Betreiber kontaktieren.'], 500);
        }
        respond(['ok' => true]);
    }

    if (preg_match('#^/documents/(\\d+)/extract$#', $path, $matches) === 1 && $method === 'POST') {
        $statement = $db->query("SELECT property_id, storage_key, mime_type FROM documents WHERE id = " . (int)$matches[1] . " AND property_id IN ({$visiblePropertySql})");
        $document = $statement->fetch();
        if (!$document) {
            respond(['error' => 'Dokument nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$document['property_id'], 'edit');
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR . $document['storage_key'];
        if (!is_file($file)) {
            respond(['error' => 'Dokumentendatei wurde nicht gefunden.'], 404);
        }
        $result = extract_invoice_data($file, (string)$document['mime_type'], configured_gemini_model($db));
        if (isset($result['error'])) {
            respond(['error' => 'Der Rechnungsbetrag konnte nicht erkannt werden (' . rtrim($result['error'], '.') . '). Bitte manuell erfassen.'], 422);
        }
        respond(['suggestion' => $result]);
    }

    if (preg_match('#^/documents/(\d+)/download$#', $path, $matches) === 1 && $method === 'GET') {
        $statement = $db->query("SELECT storage_key, original_name, mime_type FROM documents WHERE id = " . (int)$matches[1] . " AND property_id IN ({$visiblePropertySql})");
        $document = $statement->fetch();
        if (!$document) {
            respond(['error' => 'Dokument nicht gefunden.'], 404);
        }
        $storage = getenv('APP_STORAGE_PATH') ?: dirname(__DIR__) . '/../storage';
        $file = rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'documents' . DIRECTORY_SEPARATOR . $document['storage_key'];
        if (!is_file($file)) {
            respond(['error' => 'Dokumentendatei wurde nicht gefunden.'], 404);
        }
        // Vorschau nur für Formate, die der Browser gefahrlos inline rendert;
        // Office-Dateien bleiben Download. nosniff verhindert MIME-Sniffing.
        $inline = $queryInt('inline') === 1
            && in_array($document['mime_type'], ['application/pdf', 'image/jpeg', 'image/png'], true);
        header('Content-Type: ' . $document['mime_type']);
        header('Content-Length: ' . filesize($file));
        header('X-Content-Type-Options: nosniff');
        if ($inline) {
            // Hochgeladene PDFs können Skripte enthalten; Sandbox neutralisiert sie.
            header("Content-Security-Policy: default-src 'none'; sandbox");
        }
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="download"; filename*=UTF-8\'\'' . rawurlencode((string)$document['original_name']));
        header('Cache-Control: private, no-store');
        session_write_close();
        readfile($file);
        exit;
    }
}
