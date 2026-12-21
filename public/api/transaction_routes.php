<?php
declare(strict_types=1);

function transaction_input_labels(array $input, array $existingLabels = []): ?array
{
    // The array takes precedence over the compatibility field when both are sent.
    if (array_key_exists('labels', $input)) {
        if (!is_array($input['labels']) || !array_is_list($input['labels']) || count($input['labels']) > 20) {
            throw new DomainException('Bitte höchstens 20 Labels als Liste angeben.', 422);
        }
        $values = $input['labels'];
    } elseif (array_key_exists('label', $input)) {
        $values = [$input['label']];
    } else {
        return null;
    }
    $labels = [];
    foreach ($values as $value) {
        if (!is_string($value) || mb_strlen($value) > 100) {
            throw new DomainException('Labels müssen Texte mit höchstens 100 Zeichen sein.', 422);
        }
        if ($value !== '' && preg_match('/[\s\p{Z}]/u', $value) && !in_array($value, $existingLabels, true)) {
            throw new DomainException('Neue Labels dürfen keine Leerzeichen enthalten.', 422);
        }
        if ($value !== '' && !in_array(mb_strtolower($value), array_map('mb_strtolower', $labels), true)) {
            $labels[] = $value;
        }
    }
    return $labels;
}

// Bekannte Kategorien je Art, gespiegelt aus src/api.ts
// (incomeCategories/expenseCategories). Fremd-/Custom-Kategorien bleiben
// wie bei POST/PUT erlaubt; abgelehnt wird nur eine bekannte Kategorie
// der Gegenart.
function known_transaction_categories(string $kind): array
{
    return $kind === 'income'
        ? ['Mieteinnahmen', 'Reinigungspauschale', 'Airbnb', 'Booking.com', 'Direktbuchung', 'Sonstige Einnahmen']
        : ['Kreditrate', 'Zinsen', 'Tilgung', 'Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Provisionen', 'Plattformgebühren', 'Sonstige Kosten'];
}

function canonical_tenant_labels(PDO $db, int $propertyId, array $labels): array
{
    if ($labels === []) return $labels;
    $query = $db->prepare('SELECT tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id JOIN properties p ON p.id = t.property_id WHERE p.tenant_id = (SELECT tenant_id FROM properties WHERE id = ?) ORDER BY tl.label');
    $query->execute([$propertyId]);
    $existing = [];
    foreach ($query->fetchAll(PDO::FETCH_COLUMN) as $label) $existing[mb_strtolower($label)] ??= $label;
    $canonical = [];
    foreach ($labels as $label) {
        $mapped = $existing[mb_strtolower($label)] ?? $label;
        if (!in_array(mb_strtolower($mapped), array_map('mb_strtolower', $canonical), true)) $canonical[] = $mapped;
    }
    return $canonical;
}

function replace_transaction_labels(PDO $db, int $transactionId, array $labels): void
{
    $db->prepare('DELETE FROM transaction_labels WHERE transaction_id = ?')->execute([$transactionId]);
    $insert = $db->prepare('INSERT INTO transaction_labels (transaction_id, label, position) VALUES (?, ?, ?)');
    foreach ($labels as $position => $label) {
        $insert->execute([$transactionId, $label, $position]);
    }
}

function handle_transaction_list_routes(string $path, string $method, PDO $db, array $user, string $visiblePropertySql, array $queryParams, callable $queryInt): void
{
    if ($path === '/transactions' && $method === 'GET') {
        $propertyId = $queryInt('property_id') ?: null;
        $transactionId = $queryInt('transaction_id');
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT t.id, t.property_id, p.name AS property_name, t.kind, t.category, t.label, t.amount, t.transaction_date, t.description,
            u.name AS created_by_name, u.avatar_key AS created_by_avatar_key,
            d.id AS document_id, d.original_name AS document_name
            FROM transactions t JOIN properties p ON p.id = t.property_id JOIN users u ON u.id = t.user_id
            LEFT JOIN document_transactions dt ON dt.transaction_id = t.id
            LEFT JOIN documents d ON d.id = dt.document_id AND d.property_id = t.property_id
            WHERE t.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND t.property_id = ?';
            $params[] = $propertyId;
        }
        $label = trim((string)($queryParams['label'] ?? ''));
        if ($label !== '') {
            $query .= ' AND EXISTS (SELECT 1 FROM transaction_labels tl WHERE tl.transaction_id = t.id AND tl.label = ?)';
            $params[] = $label;
        }
        if ($transactionId !== false && $transactionId !== null && $transactionId > 0) {
            $query .= ' AND t.id = ?';
            $params[] = $transactionId;
        }
        $year = $queryInt('year');
        $month = $queryInt('month');
        if ($year !== false && $year !== null && $year >= 2000 && $year <= 2100
            && $month !== false && $month !== null && $month >= 1 && $month <= 12) {
            $periodStart = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
            $query .= ' AND t.transaction_date >= ? AND t.transaction_date < ?';
            $params[] = $periodStart->format('Y-m-d');
            $params[] = $periodStart->modify('+1 month')->format('Y-m-d');
        }
        $limit = ($queryParams['export'] ?? '') === '1' ? 10000 : 100;
        $query .= ' ORDER BY t.transaction_date DESC, t.id DESC LIMIT ' . $limit;
        $statement = $db->prepare($query);
        $statement->execute($params);
        $transactions = $statement->fetchAll();
        $labelsByTransaction = [];
        if ($transactions !== []) {
            $ids = array_values(array_unique(array_column($transactions, 'id')));
            $placeholders = implode(',', array_fill(0, count($ids), '?'));
            $transactionLabels = $db->prepare("SELECT transaction_id, label FROM transaction_labels WHERE transaction_id IN ({$placeholders}) ORDER BY position, label");
            $transactionLabels->execute($ids);
            foreach ($transactionLabels->fetchAll() as $row) {
                $labelsByTransaction[$row['transaction_id']][] = $row['label'];
            }
        }
        foreach ($transactions as &$transaction) {
            $transaction['labels'] = $labelsByTransaction[$transaction['id']] ?? [];
        }
        unset($transaction);
        $yearExpression = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
            ? "CAST(strftime('%Y', t.transaction_date) AS INTEGER)"
            : 'YEAR(t.transaction_date)';
        $labelQuery = "SELECT tl.label, {$yearExpression} AS year,
            SUM(CASE WHEN t.kind = 'income' THEN t.amount ELSE -t.amount END) AS total,
            SUM(CASE WHEN t.kind = 'income' THEN t.amount ELSE 0 END) AS income,
            SUM(CASE WHEN t.kind = 'expense' THEN t.amount ELSE 0 END) AS expense
            FROM transactions t JOIN transaction_labels tl ON tl.transaction_id = t.id WHERE t.property_id IN ({$visiblePropertySql})";
        $labelParams = [];
        if ($propertyId !== null) {
            $labelQuery .= ' AND t.property_id = ?';
            $labelParams[] = $propertyId;
        }
        $labelQuery .= ' GROUP BY tl.label, year ORDER BY tl.label, year';
        $labelStatement = $db->prepare($labelQuery);
        $labelStatement->execute($labelParams);
        $availableLabels = [];
        foreach ($db->query("SELECT DISTINCT tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id WHERE t.property_id IN ({$visiblePropertySql}) ORDER BY tl.label")->fetchAll(PDO::FETCH_COLUMN) as $availableLabel) {
            if (!in_array(mb_strtolower($availableLabel), array_map('mb_strtolower', $availableLabels), true)) $availableLabels[] = $availableLabel;
        }
        respond(['transactions' => $transactions, 'label_totals' => $labelStatement->fetchAll(), 'available_labels' => $availableLabels]);
    }
}

function handle_transaction_write_routes(string $path, string $method, PDO $db, array $user, int $userId, callable $readBody): void
{
    if ($path === '/transactions/bulk' && $method === 'PATCH') {
        $input = $readBody();
        $rawIds = $input['ids'] ?? null;
        if (!is_array($rawIds) || !array_is_list($rawIds) || count($rawIds) < 1 || count($rawIds) > 100) {
            respond(['error' => 'Bitte 1 bis 100 Einträge auswählen.'], 422);
        }
        $ids = [];
        foreach ($rawIds as $rawId) {
            $id = is_int($rawId) || (is_string($rawId) && ctype_digit($rawId)) ? (int)$rawId : false;
            if (!$id || $id < 1 || in_array($id, $ids, true)) {
                respond(['error' => 'Die Auswahl enthält ungültige oder doppelte Einträge.'], 422);
            }
            $ids[] = $id;
        }
        $hasCategory = array_key_exists('category', $input);
        $category = $hasCategory && is_string($input['category']) ? trim($input['category']) : '';
        if ($hasCategory && ($category === '' || mb_strlen($category) > 80)) {
            respond(['error' => 'Bitte eine Kategorie mit höchstens 80 Zeichen angeben.'], 422);
        }
        $hasLabels = array_key_exists('add_labels', $input);
        if (!$hasCategory && !$hasLabels) {
            respond(['error' => 'Bitte eine Kategorie oder ein Label angeben.'], 422);
        }
        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $lookup = $db->prepare("SELECT t.id, t.property_id, p.tenant_id FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.id IN ({$placeholders})");
        $lookup->execute($ids);
        $rows = $lookup->fetchAll();
        if (count($rows) !== count($ids)) {
            respond(['error' => 'Mindestens ein Eintrag wurde nicht gefunden.'], 404);
        }
        $propertyIds = array_values(array_unique(array_map(static fn(array $row): int => (int)$row['property_id'], $rows)));
        foreach ($propertyIds as $propertyId) {
            require_property_access($db, $user, $propertyId, 'edit');
        }
        // Eine Auswahl darf nur einen Mandanten umfassen: Label-Regeln
        // (z. B. die Ausnahme für bestehende Leerzeichen-Labels) gelten
        // mandantenlokal und würden sonst über Mandanten hinweg vermischt.
        if (count(array_unique(array_map(static fn(array $row): int => (int)$row['tenant_id'], $rows))) > 1) {
            respond(['error' => 'Bitte nur Einträge eines Mandanten auswählen.'], 422);
        }
        $addLabels = [];
        if ($hasLabels) {
            $propertyPlaceholders = implode(',', array_fill(0, count($propertyIds), '?'));
            $tenantLabels = $db->prepare("SELECT DISTINCT tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id JOIN properties p ON p.id = t.property_id WHERE p.tenant_id IN (SELECT tenant_id FROM properties WHERE id IN ({$propertyPlaceholders}))");
            $tenantLabels->execute($propertyIds);
            $addLabels = transaction_input_labels(['labels' => $input['add_labels']], $tenantLabels->fetchAll(PDO::FETCH_COLUMN)) ?? [];
            if ($addLabels === [] && !$hasCategory) {
                respond(['error' => 'Bitte eine Kategorie oder ein Label angeben.'], 422);
            }
        }
        $pushEventIds = [];
        $db->beginTransaction();
        try {
            // Gleicher Lifecycle-Lock wie bei Mitgliedschaftsänderungen
            // (tenant_routes.php): So kann eine Rolle nicht zwischen
            // Berechtigungsprüfung unter Sperre und den Schreibzugriffen
            // entzogen oder herabgestuft werden.
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $locked = $db->prepare("SELECT t.id, t.property_id, t.kind, t.category, p.tenant_id FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.id IN ({$placeholders}){$lock}");
            $locked->execute($ids);
            $transactions = $locked->fetchAll();
            if (count($transactions) !== count($ids)) {
                throw new DomainException('Mindestens ein Eintrag wurde nicht gefunden.', 404);
            }
            if (count(array_unique(array_map(static fn(array $row): int => (int)$row['tenant_id'], $transactions))) > 1) {
                throw new DomainException('Bitte nur Einträge eines Mandanten auswählen. Es wurde nichts geändert.', 422);
            }
            // Berechtigung unter Lock erneut prüfen: Die Auswahl kann sich
            // zwischen Vorprüfung und Sperren geändert haben (z. B. Eintrag
            // einer anderen Ferienwohnung zugeordnet oder Rolle entzogen).
            // require_property_access antwortet im Fehlerfall direkt mit
            // 403/404; geschrieben wurde bis hierher nichts, die offene
            // Transaktion rollt beim Verbindungsende zurück.
            foreach (array_values(array_unique(array_map(static fn(array $row): int => (int)$row['property_id'], $transactions))) as $lockedPropertyId) {
                require_property_access($db, $user, $lockedPropertyId, 'edit');
            }
            if ($hasCategory) {
                foreach ($transactions as $transaction) {
                    $ownCategories = known_transaction_categories((string)$transaction['kind']);
                    $otherCategories = known_transaction_categories($transaction['kind'] === 'income' ? 'expense' : 'income');
                    if (in_array($category, $otherCategories, true) && !in_array($category, $ownCategories, true)) {
                        throw new DomainException('Die Kategorie gehört zur anderen Art (Einnahme/Ausgabe). Es wurde nichts geändert.', 422);
                    }
                }
            }
            $labelsByTransaction = [];
            if ($addLabels !== []) {
                $labelQuery = $db->prepare("SELECT transaction_id, label FROM transaction_labels WHERE transaction_id IN ({$placeholders}) ORDER BY position, label{$lock}");
                $labelQuery->execute($ids);
                foreach ($labelQuery->fetchAll() as $row) {
                    $labelsByTransaction[(int)$row['transaction_id']][] = $row['label'];
                }
            }
            // Alle Änderungen erst vollständig berechnen, damit ein
            // Label-Limit die ganze Auswahl zurückrollt statt nur einen Teil.
            $updates = [];
            $canonicalByTenant = [];
            foreach ($transactions as $transaction) {
                $transactionId = (int)$transaction['id'];
                $propertyId = (int)$transaction['property_id'];
                $existingLabels = $labelsByTransaction[$transactionId] ?? [];
                $mergedLabels = null;
                if ($addLabels !== []) {
                    $mergedLabels = $existingLabels;
                    // Kanonische Schreibweise hängt nur am Mandanten:
                    // pro tenant_id cachen statt pro Eintrag oder
                    // Ferienwohnung unter Lock erneut abzufragen (N+1).
                    $tenantId = (int)$transaction['tenant_id'];
                    $canonicalByTenant[$tenantId] ??= canonical_tenant_labels($db, $propertyId, $addLabels);
                    foreach ($canonicalByTenant[$tenantId] as $label) {
                        if (!in_array(mb_strtolower($label), array_map('mb_strtolower', $mergedLabels), true)) {
                            $mergedLabels[] = $label;
                        }
                    }
                    if (count($mergedLabels) > 20) {
                        throw new DomainException('Ein Eintrag hätte mehr als 20 Labels. Es wurde nichts geändert.', 422);
                    }
                }
                $categoryChanged = $hasCategory && (string)$transaction['category'] !== $category;
                $labelsChanged = $mergedLabels !== null
                    && array_map('mb_strtolower', $mergedLabels) !== array_map('mb_strtolower', $existingLabels);
                // No-Op überspringen: kein Update, kein Audit-Event, kein Push.
                if (!$categoryChanged && !$labelsChanged) {
                    continue;
                }
                $updates[] = [$transactionId, $propertyId, $labelsChanged ? $mergedLabels : null, $categoryChanged];
            }
            foreach ($updates as [$transactionId, $propertyId, $mergedLabels, $categoryChanged]) {
                if ($categoryChanged && $mergedLabels !== null) {
                    $db->prepare('UPDATE transactions SET category = ?, label = ? WHERE id = ?')
                        ->execute([$category, $mergedLabels[0] ?? '', $transactionId]);
                } elseif ($categoryChanged) {
                    $db->prepare('UPDATE transactions SET category = ? WHERE id = ?')
                        ->execute([$category, $transactionId]);
                } else {
                    $db->prepare('UPDATE transactions SET label = ? WHERE id = ?')
                        ->execute([$mergedLabels[0] ?? '', $transactionId]);
                }
                if ($mergedLabels !== null) {
                    replace_transaction_labels($db, $transactionId, $mergedLabels);
                }
                $pushEventIds[] = record_audit_event($db, $userId, $propertyId, 'transaction', $transactionId, 'updated');
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        foreach ($pushEventIds as $pushEventId) {
            schedule_push_notification_delivery($db, $pushEventId);
        }
        respond(['ok' => true, 'updated' => count($pushEventIds)]);
    }

    if ($path === '/transactions' && $method === 'POST') {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $kind = $input['kind'] ?? '';
        $category = trim((string)($input['category'] ?? ''));
        $labels = transaction_input_labels($input) ?? [];
        $label = $labels[0] ?? '';
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['transaction_date'] ?? '';
        $description = trim((string)($input['description'] ?? ''));
        if (!$propertyId || !in_array($kind, ['income', 'expense'], true) || $category === '' || mb_strlen($category) > 80 || mb_strlen($label) > 100
            || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 500) {
            respond(['error' => 'Bitte prüfen Sie Datum, Betrag, Kategorie und Label.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $labels = canonical_tenant_labels($db, (int)$propertyId, $labels);
        $label = $labels[0] ?? '';
        $documentId = null;
        if (array_key_exists('document_id', $input)) {
            $documentId = filter_var($input['document_id'], FILTER_VALIDATE_INT);
            if (!$documentId || $documentId < 1) {
                respond(['error' => 'Ungültiges Dokument.'], 422);
            }
        }
        $db->beginTransaction();
        try {
            // Wie Bulk/PUT/DELETE mit Mitgliedschaftsänderungen
            // serialisieren und Berechtigung unter Sperre erneut prüfen.
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            require_property_access($db, $user, (int)$propertyId, 'edit');
            if ($documentId !== null) {
                $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
                $documentQuery = $db->prepare('SELECT id FROM documents WHERE id = ? AND property_id = ?' . $lock);
                $documentQuery->execute([$documentId, $propertyId]);
                if (!$documentQuery->fetchColumn()) {
                    $db->rollBack();
                    respond(['error' => 'Dokument nicht gefunden oder einer anderen Ferienwohnung zugeordnet.'], 404);
                }
                $existing = $db->prepare('SELECT transaction_id FROM document_transactions WHERE document_id = ?');
                $existing->execute([$documentId]);
                if ($transactionId = $existing->fetchColumn()) {
                    $db->commit();
                    respond(['id' => (int)$transactionId, 'duplicate' => true]);
                }
            }
            $statement = $db->prepare('INSERT INTO transactions (user_id, property_id, kind, category, label, amount, transaction_date, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            $statement->execute([$userId, $propertyId, $kind, $category, $label, $amount, $date, $description]);
            $transactionId = (int)$db->lastInsertId();
            replace_transaction_labels($db, $transactionId, $labels);
            if ($documentId !== null) {
                $link = $db->prepare('INSERT INTO document_transactions (document_id, transaction_id) VALUES (?, ?)');
                $link->execute([$documentId, $transactionId]);
            }
            $pushEventId = record_audit_event($db, $userId, (int)$propertyId, 'transaction', $transactionId, 'created');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        schedule_push_notification_delivery($db, $pushEventId);
        respond(['id' => $transactionId], 201);
    }

    $updatingTransaction = preg_match('#^/transactions/(\d+)$#', $path, $transactionMatches) === 1 && $method === 'PUT';
    if ($updatingTransaction) {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $kind = $input['kind'] ?? '';
        $category = trim((string)($input['category'] ?? ''));
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['transaction_date'] ?? '';
        $description = trim((string)($input['description'] ?? ''));
        if (!$propertyId || !in_array($kind, ['income', 'expense'], true) || $category === '' || mb_strlen($category) > 80
            || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 500) {
            respond(['error' => 'Bitte prüfen Sie Datum, Betrag, Kategorie und Label.'], 422);
        }
        $transactionId = (int)$transactionMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM transactions WHERE id = ?');
        $lookup->execute([$transactionId]);
        $existingPropertyId = $lookup->fetchColumn();
        if ($existingPropertyId === false) {
            respond(['error' => 'Eintrag nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$existingPropertyId, 'edit');
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $existingLabelsQuery = $db->prepare('SELECT label FROM transaction_labels WHERE transaction_id = ?');
        $existingLabelsQuery->execute([$transactionId]);
        $existingLabels = $existingLabelsQuery->fetchAll(PDO::FETCH_COLUMN);
        $labels = transaction_input_labels($input, $existingLabels);
        if ($labels !== null) $labels = canonical_tenant_labels($db, (int)$propertyId, $labels);
        $label = $labels === null ? null : ($labels[0] ?? '');
        if ((int)$existingPropertyId !== (int)$propertyId) {
            $documentLink = $db->prepare('SELECT 1 FROM document_transactions WHERE transaction_id = ?');
            $documentLink->execute([$transactionId]);
            if ($documentLink->fetchColumn()) {
                respond(['error' => 'Ein Eintrag mit verknüpftem Dokument kann nicht einer anderen Ferienwohnung zugeordnet werden.'], 409);
            }
        }
        $db->beginTransaction();
        try {
            // Mit Bulk-/Inline-Updates serialisieren (gleicher Lifecycle-
            // und Zeilen-Lock), damit ein veraltetes Edit-Formular eine
            // parallele Kategorie-/Label-Änderung nicht still überschreibt.
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $currentQuery = $db->prepare('SELECT property_id, category FROM transactions WHERE id = ?' . $lock);
            $currentQuery->execute([$transactionId]);
            $current = $currentQuery->fetch();
            if ($current === false) {
                throw new DomainException('Eintrag nicht gefunden.', 404);
            }
            require_property_access($db, $user, (int)$current['property_id'], 'edit');
            // Auch die Ziel-Ferienwohnung unter Lock erneut prüfen: Die
            // Berechtigung dort kann seit der Vorprüfung entzogen sein.
            require_property_access($db, $user, (int)$propertyId, 'edit');
            if ((int)$current['property_id'] !== (int)$existingPropertyId) {
                throw new DomainException('Der Eintrag wurde zwischenzeitlich geändert. Bitte erneut laden.', 409);
            }
            // Optimistische Prüfung: Das Edit-Formular sendet Kategorie und
            // Labels, die es geladen hat. Weichen sie ab, war parallel ein
            // Inline-/Bulk-Update aktiv – nicht still überschreiben.
            if (array_key_exists('expected_category', $input)
                && (!is_string($input['expected_category']) || $input['expected_category'] !== (string)$current['category'])) {
                throw new DomainException('Der Eintrag wurde zwischenzeitlich geändert. Bitte erneut laden.', 409);
            }
            if (array_key_exists('expected_labels', $input)) {
                $expectedLabels = transaction_input_labels(['labels' => $input['expected_labels']], $existingLabels) ?? [];
                $currentLabelsQuery = $db->prepare('SELECT label FROM transaction_labels WHERE transaction_id = ? ORDER BY position, label' . $lock);
                $currentLabelsQuery->execute([$transactionId]);
                $normalize = static function (array $values): array {
                    $normalized = array_map('mb_strtolower', $values);
                    sort($normalized);
                    return $normalized;
                };
                if ($normalize($expectedLabels) !== $normalize($currentLabelsQuery->fetchAll(PDO::FETCH_COLUMN))) {
                    throw new DomainException('Der Eintrag wurde zwischenzeitlich geändert. Bitte erneut laden.', 409);
                }
            }
            $update = $db->prepare('UPDATE transactions SET property_id = ?, kind = ?, category = ?, label = COALESCE(?, label), amount = ?, transaction_date = ?, description = ? WHERE id = ?');
            $update->execute([$propertyId, $kind, $category, $label, $amount, $date, $description, $transactionId]);
            if ($labels !== null) {
                replace_transaction_labels($db, $transactionId, $labels);
            }
            $pushEventId = record_audit_event($db, $userId, (int)$propertyId, 'transaction', $transactionId, 'updated');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        schedule_push_notification_delivery($db, $pushEventId);
        respond(['ok' => true]);
    }

    if (preg_match('#^/transactions/(\d+)$#', $path, $transactionMatches) === 1 && $method === 'DELETE') {
        $transactionId = (int)$transactionMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM transactions WHERE id = ?');
        $lookup->execute([$transactionId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Eintrag nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $db->beginTransaction();
        try {
            // Wie Bulk/PUT mit Mitgliedschaftsänderungen serialisieren und
            // Berechtigung unter Sperre erneut prüfen.
            $db->exec('UPDATE admin_bootstrap_lock SET id = id WHERE id = 1');
            $lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
            $currentQuery = $db->prepare('SELECT property_id FROM transactions WHERE id = ?' . $lock);
            $currentQuery->execute([$transactionId]);
            $currentPropertyId = $currentQuery->fetchColumn();
            if ($currentPropertyId === false) {
                throw new DomainException('Eintrag nicht gefunden.', 404);
            }
            require_property_access($db, $user, (int)$currentPropertyId, 'edit');
            $propertyId = (int)$currentPropertyId;
            $delete = $db->prepare('DELETE FROM transactions WHERE id = ?');
            $delete->execute([$transactionId]);
            $pushEventId = record_audit_event($db, $userId, (int)$propertyId, 'transaction', $transactionId, 'deleted');
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
        schedule_push_notification_delivery($db, $pushEventId);
        respond(['ok' => true]);
    }
}
