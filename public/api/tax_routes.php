<?php
declare(strict_types=1);

function handle_tax_routes(string $path, string $method, PDO $db, array $user, int $userId, string $visiblePropertySql, ?int $selectedTenantId, array $query, callable $readBody): void
{
    if ($path === '/tax/export-history' && in_array($method, ['GET', 'POST'], true)) {
        if ($selectedTenantId === null) {
            respond(['error' => 'Bitte wählen Sie zuerst einen Mandanten aus.'], 422);
        }
        $tenant = tenant_access($db, $user, $selectedTenantId);
        if ($method === 'GET') {
            $history = $db->prepare('SELECT h.id, h.export_format, h.tax_year, h.property_name, h.created_at, t.name AS tenant_name, COALESCE(u.name, ?) AS created_by_name
                FROM tax_export_history h
                JOIN tenants t ON t.id = h.tenant_id
                LEFT JOIN users u ON u.id = h.created_by
                WHERE h.tenant_id = ?
                ORDER BY h.created_at DESC, h.id DESC
                LIMIT 100');
            $history->execute(['Unbekannt', $selectedTenantId]);
            respond(['history' => $history->fetchAll()]);
        }

        $input = $readBody();
        $expectedTenantId = filter_var($input['tenant_id'] ?? null, FILTER_VALIDATE_INT);
        if ($expectedTenantId !== $selectedTenantId) {
            respond(['error' => 'Der Mandant hat sich geändert. Bitte laden Sie die Steuerübersicht erneut.'], 409);
        }
        $format = $input['format'] ?? null;
        $year = filter_var($input['year'] ?? null, FILTER_VALIDATE_INT);
        $propertyId = ($input['property_id'] ?? null) === null || ($input['property_id'] ?? '') === ''
            ? null
            : filter_var($input['property_id'], FILTER_VALIDATE_INT);
        if (!is_string($format) || !in_array($format, ['pdf', 'xlsx', 'csv'], true)
            || $year === false || $year < 2000 || $year > 2100
            || ($propertyId !== null && ($propertyId === false || $propertyId < 1))) {
            respond(['error' => 'Bitte prüfen Sie Exportformat, Steuerjahr und Ferienwohnung.'], 422);
        }
        $propertyName = 'Alle Ferienwohnungen';
        if ($propertyId !== null) {
            require_property_access($db, $user, (int)$propertyId);
            $property = $db->prepare('SELECT name FROM properties WHERE id = ? AND tenant_id = ?');
            $property->execute([(int)$propertyId, $selectedTenantId]);
            $propertyName = $property->fetchColumn();
            if ($propertyName === false) {
                respond(['error' => 'Die Ferienwohnung gehört nicht zum gewählten Mandanten.'], 403);
            }
        }
        $insert = $db->prepare('INSERT INTO tax_export_history (tenant_id, created_by, export_format, tax_year, property_id, property_name) VALUES (?, ?, ?, ?, ?, ?)');
        $insert->execute([$selectedTenantId, $userId, $format, $year, $propertyId, $propertyName]);
        $id = (int)$db->lastInsertId();
        $created = $db->prepare('SELECT created_at FROM tax_export_history WHERE id = ? AND tenant_id = ?');
        $created->execute([$id, $selectedTenantId]);
        respond(['entry' => [
            'id' => $id,
            'export_format' => $format,
            'tax_year' => (int)$year,
            'property_name' => $propertyName,
            'created_at' => (string)$created->fetchColumn(),
            'tenant_name' => $tenant['name'],
            'created_by_name' => $user['name'],
        ]], 201);
    }

    if ($path === '/property-tax' && $method === 'GET') {
        $statement = $db->query("SELECT s.id, s.property_id, p.name AS property_name, s.annual_amount, s.interval_months, s.next_due FROM property_tax_settings s JOIN properties p ON p.id = s.property_id WHERE s.property_id IN ({$visiblePropertySql}) ORDER BY p.name");
        $payments = $db->query("SELECT id, property_id, payment_date, amount, description FROM property_tax_payments WHERE property_id IN ({$visiblePropertySql}) ORDER BY payment_date DESC, id DESC");
        respond(['settings' => $statement->fetchAll(), 'payments' => $payments->fetchAll()]);
    }

    if ($path === '/property-tax' && $method === 'POST') {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $amount = filter_var($input['annual_amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $interval = filter_var($input['interval_months'] ?? 12, FILTER_VALIDATE_INT);
        $nextDue = $input['next_due'] ?? '';
        if (!$propertyId || $amount === false || $amount <= 0 || $interval === false || !in_array($interval, [1, 3, 6, 12], true) || !valid_date($nextDue)) {
            respond(['error' => 'Bitte prüfen Sie Grundsteuerbetrag, Intervall und Fälligkeit.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $exists = $db->prepare('SELECT id FROM property_tax_settings WHERE property_id = ?');
        $exists->execute([$propertyId]);
        if ($exists->fetchColumn()) {
            $save = $db->prepare('UPDATE property_tax_settings SET annual_amount = ?, interval_months = ?, next_due = ? WHERE property_id = ?');
            $save->execute([$amount, $interval, $nextDue, $propertyId]);
        } else {
            $save = $db->prepare('INSERT INTO property_tax_settings (user_id, property_id, annual_amount, interval_months, next_due) VALUES (?, ?, ?, ?, ?)');
            $save->execute([$userId, $propertyId, $amount, $interval, $nextDue]);
        }
        respond(['ok' => true], 201);
    }

    if ($path === '/property-tax/payments' && $method === 'POST') {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['payment_date'] ?? '';
        $description = trim((string)($input['description'] ?? 'Grundsteuer'));
        if (!$propertyId || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 255) {
            respond(['error' => 'Bitte prüfen Sie die Zahlungsangaben.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $save = $db->prepare('INSERT INTO property_tax_payments (user_id, property_id, payment_date, amount, description) VALUES (?, ?, ?, ?, ?)');
        $save->execute([$userId, $propertyId, $date, $amount, $description]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/property-tax/payments/(\d+)$#', $path, $paymentMatches) === 1 && $method === 'PUT') {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['payment_date'] ?? '';
        $description = trim((string)($input['description'] ?? 'Grundsteuer'));
        if (!$propertyId || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 255) {
            respond(['error' => 'Bitte prüfen Sie die Zahlungsangaben.'], 422);
        }
        $existing = $db->prepare('SELECT property_id FROM property_tax_payments WHERE id = ?');
        $existing->execute([(int)$paymentMatches[1]]);
        $existingPropertyId = $existing->fetchColumn();
        if ($existingPropertyId === false) {
            respond(['error' => 'Grundsteuerzahlung nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$existingPropertyId, 'edit');
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $save = $db->prepare('UPDATE property_tax_payments SET property_id = ?, payment_date = ?, amount = ?, description = ? WHERE id = ?');
        $save->execute([$propertyId, $date, $amount, $description, (int)$paymentMatches[1]]);
        respond(['ok' => true]);
    }

    if ($path === '/tax/profile' && in_array($method, ['GET', 'PUT'], true)) {
        if ($selectedTenantId === null) {
            respond(['error' => 'Bitte wählen Sie zuerst einen Mandanten aus.'], 422);
        }
        $tenant = tenant_access($db, $user, $selectedTenantId);
        $fields = [
            'client_name' => 160, 'client_address' => 500, 'tax_number' => 80, 'tax_id' => 32,
            'advisor_name' => 160, 'advisor_email' => 254, 'advisor_phone' => 80,
        ];
        if ($method === 'GET') {
            $profile = $db->prepare('SELECT client_name, client_address, tax_number, tax_id, advisor_name, advisor_email, advisor_phone FROM tenant_tax_profiles WHERE tenant_id = ?');
            $profile->execute([$selectedTenantId]);
            $values = $profile->fetch() ?: array_fill_keys(array_keys($fields), '');
            respond(['profile' => $values, 'can_edit' => in_array($tenant['membership_role'], ['owner', 'user'], true)]);
        }
        if (!in_array($tenant['membership_role'], ['owner', 'user'], true)) {
            respond(['error' => 'Für diese Aktion benötigen Sie Bearbeitungsrechte.'], 403);
        }
        $input = $readBody();
        $values = [];
        foreach ($fields as $field => $maxLength) {
            $value = $input[$field] ?? '';
            if (!is_string($value) || mb_strlen($value) > $maxLength) {
                respond(['error' => 'Bitte prüfen Sie die Angaben für Mandant und Steuerberater.'], 422);
            }
            $values[$field] = trim($value);
        }
        if ($values['advisor_email'] !== '' && !filter_var($values['advisor_email'], FILTER_VALIDATE_EMAIL)) {
            respond(['error' => 'Bitte geben Sie eine gültige E-Mail-Adresse des Steuerberaters ein.'], 422);
        }
        $columns = implode(', ', array_keys($fields));
        $placeholders = implode(', ', array_fill(0, count($fields) + 1, '?'));
        $updates = implode(', ', array_map(static fn(string $field): string => "$field = VALUES($field)", array_keys($fields)));
        $sqliteUpdates = implode(', ', array_map(static fn(string $field): string => "$field = excluded.$field", array_keys($fields)));
        $sql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
            ? "INSERT INTO tenant_tax_profiles (tenant_id, $columns) VALUES ($placeholders) ON CONFLICT(tenant_id) DO UPDATE SET $sqliteUpdates"
            : "INSERT INTO tenant_tax_profiles (tenant_id, $columns) VALUES ($placeholders) ON DUPLICATE KEY UPDATE $updates";
        $db->prepare($sql)->execute([$selectedTenantId, ...array_values($values)]);
        respond(['profile' => $values]);
    }

    if ($path === '/tax/euer' && $method === 'GET') {
        $year = filter_var($query['year'] ?? date('Y'), FILTER_VALIDATE_INT);
        $propertyId = isset($query['property_id']) ? filter_var($query['property_id'], FILTER_VALIDATE_INT) : null;
        if ($year === false || $year < 2000 || $year > 2100) {
            respond(['error' => 'Ungültiges Steuerjahr.'], 422);
        }
        if ($propertyId !== null && ($propertyId === false || $propertyId < 1)) {
            respond(['error' => 'Ungültige Ferienwohnung.'], 422);
        }
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        respond(build_tax_report($db, $propertyFilter, $year));
    }
}

function handle_tax_csv_route(string $path, string $method, PDO $db, array $user, string $visiblePropertySql, callable $queryInt): void
{
    if ($path === '/export.euer.csv' && $method === 'GET') {
        $year = $queryInt('year') ?: (int)date('Y');
        $propertyId = $queryInt('property_id') ?: null;
        if ($year < 2000 || $year > 2100) {
            respond(['error' => 'Ungültiges Steuerjahr.'], 422);
        }
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $query = "SELECT t.transaction_date, p.name, t.kind, t.category, t.amount, t.description FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.property_id IN ({$propertyFilter}) AND t.transaction_date >= ? AND t.transaction_date < ? ORDER BY t.transaction_date";
        $statement = $db->prepare($query);
        $statement->execute([sprintf('%04d-01-01', $year), sprintf('%04d-01-01', $year + 1)]);
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="euer-' . $year . '.csv"');
        header('Cache-Control: private, no-store');
        $output = fopen('php://output', 'w');
        fwrite($output, "\xEF\xBB\xBF");
        fputcsv($output, ['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Betrag', 'Beschreibung'], ';');
        $writeRow = static function (array $row) use ($output): void {
            foreach ([1, 3, 5] as $index) {
                if (preg_match('/^[\x00-\x20]*[=+\-@]/', (string)($row[$index] ?? ''))) {
                    $row[$index] = "'" . $row[$index];
                }
            }
            fputcsv($output, $row, ';');
        };
        while ($row = $statement->fetch(PDO::FETCH_NUM)) {
            $row[2] = $row[2] === 'income' ? 'Einnahme' : 'Ausgabe';
            $writeRow($row);
        }
        $taxPayments = $db->prepare("SELECT tp.property_id, p.name, tp.payment_date, tp.amount, tp.description FROM property_tax_payments tp JOIN properties p ON p.id = tp.property_id WHERE tp.property_id IN ({$propertyFilter}) AND tp.payment_date >= ? AND tp.payment_date < ?");
        $taxPayments->execute([sprintf('%04d-01-01', $year), sprintf('%04d-01-01', $year + 1)]);
        $duplicateTaxPayment = $db->prepare("SELECT id FROM transactions WHERE property_id = ? AND kind = 'expense' AND category = 'Grundsteuer' AND transaction_date = ? AND amount = ? LIMIT 1");
        while ($payment = $taxPayments->fetch()) {
            $duplicateTaxPayment->execute([(int)$payment['property_id'], $payment['payment_date'], $payment['amount']]);
            if (!$duplicateTaxPayment->fetchColumn()) {
                $writeRow([$payment['payment_date'], $payment['name'], 'Ausgabe', 'Grundsteuer', $payment['amount'], $payment['description']]);
            }
        }
        $properties = $db->query("SELECT name, purchase_price, building_price, inventory_price, purchase_date, afa_start_date, building_share, depreciation_rate FROM properties WHERE id IN ({$propertyFilter})");
        foreach ($properties->fetchAll() as $property) {
            if (empty($property['afa_start_date']) || substr((string)$property['afa_start_date'], 0, 4) > (string)$year) {
                continue;
            }
            $depreciation = calculate_afa($property, $year);
            $writeRow([sprintf('%04d-12-31', $year), $property['name'], 'Ausgabe', 'AfA', $depreciation['year_afa'], 'Jahresabschreibung']);
        }
        fclose($output);
        exit;
    }
}
