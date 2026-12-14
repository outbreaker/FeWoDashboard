<?php
declare(strict_types=1);

if (preg_match('#^/properties/(\d+)/travel-origin$#', $path, $matches) && in_array($method, ['GET', 'PUT'], true)) {
    $propertyId = (int)$matches[1];
    require_property_access($db, $user, $propertyId, $method === 'PUT' ? 'edit' : 'view');
    if ($method === 'PUT') {
        $input = request_data();
        $origin = trim((string)($input['origin_address'] ?? ''));
        if ($origin === '' || mb_strlen($origin) > 255) {
            respond(['error' => 'Bitte eine Startadresse bis 255 Zeichen angeben.'], 422);
        }
        $exists = $db->prepare('SELECT 1 FROM property_travel_origins WHERE user_id = ? AND property_id = ?');
        $exists->execute([$userId, $propertyId]);
        if ($exists->fetchColumn()) {
            $save = $db->prepare('UPDATE property_travel_origins SET origin_address = ? WHERE user_id = ? AND property_id = ?');
        } else {
            $save = $db->prepare('INSERT INTO property_travel_origins (origin_address, user_id, property_id) VALUES (?, ?, ?)');
        }
        $save->execute([$origin, $userId, $propertyId]);
        unset($_SESSION['travel_routes'][$propertyId]);
        respond(['ok' => true]);
    }
    $query = $db->prepare('SELECT origin_address FROM property_travel_origins WHERE user_id = ? AND property_id = ?');
    $query->execute([$userId, $propertyId]);
    respond(['origin_address' => $query->fetchColumn() ?: '']);
}

if ($path === '/trips/route/providers' && $method === 'GET') {
    respond(['providers' => configured_route_providers()]);
}

if ($path === '/trips/route' && $method === 'POST') {
    $input = request_data();
    $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
    if (!$propertyId || $propertyId < 1) respond(['error' => 'Ungültige Ferienwohnung.'], 422);
    require_property_access($db, $user, $propertyId, 'edit');
    $query = $db->prepare('SELECT p.address, o.origin_address FROM properties p LEFT JOIN property_travel_origins o ON o.property_id = p.id AND o.user_id = ? WHERE p.id = ?');
    $query->execute([$userId, $propertyId]);
    $addresses = $query->fetch();
    if (!$addresses['address'] || !$addresses['origin_address']) {
        respond(['error' => 'Bitte Wohnungsadresse und persönliche Startadresse in den Wohnungseinstellungen hinterlegen.'], 422);
    }
    $provider = $input['provider'] ?? '';
    $providers = configured_route_providers();
    if (!is_string($provider) || !in_array($provider, ['google', 'openrouteservice'], true) || !$providers[$provider]) {
        respond(['error' => 'Der ausgewählte Routenanbieter ist nicht konfiguriert. Bitte Anbieter auswählen oder manuelle Kilometer erfassen.'], 422);
    }
    unset($_SESSION['travel_routes'][$propertyId]);
    try {
        $route = $provider === 'google'
            ? calculate_property_route($addresses['origin_address'], $addresses['address'])
            : calculate_openrouteservice_route($addresses['origin_address'], $addresses['address']);
    } catch (RuntimeException $error) {
        respond(['error' => $error->getMessage()], 502);
    }
    $_SESSION['travel_routes'][$propertyId] = [...$route, ...$addresses, 'provider' => $provider, 'expires' => time() + 1800];
    respond($route);
}

if ($path === '/trips' && $method === 'GET') {
    $propertyId = isset($_GET['property_id']) ? filter_var($_GET['property_id'], FILTER_VALIDATE_INT) : null;
    $year = filter_var($_GET['year'] ?? date('Y'), FILTER_VALIDATE_INT);
    if ($year === false || $year < 2000 || $year > 2100 || ($propertyId !== null && (!$propertyId || $propertyId < 1))) {
        respond(['error' => 'Ungültiges Jahr oder Ferienwohnung.'], 422);
    }
    if ($propertyId !== null) require_property_access($db, $user, $propertyId);
    $filter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
    $startDate = sprintf('%04d-01-01', $year);
    $endDate = sprintf('%04d-01-01', $year + 1);
    $query = $db->prepare("SELECT t.id, t.property_id, p.name AS property_name, t.trip_date, r.return_date, t.purpose, t.outbound_km, t.return_km, t.distance_source, t.route_provider, t.distance_note,
            CASE WHEN m.role IN ('owner', 'user') AND t.user_id = ? THEN t.origin_address END AS origin_address,
            CASE WHEN m.role IN ('owner', 'user') THEN t.destination_address END AS destination_address
        FROM property_trips t JOIN properties p ON p.id = t.property_id
        JOIN tenant_memberships m ON m.tenant_id = p.tenant_id AND m.user_id = ?
        LEFT JOIN property_trip_returns r ON r.trip_id = t.id
        WHERE t.property_id IN ($filter) AND ((t.trip_date >= ? AND t.trip_date < ?) OR (r.return_date >= ? AND r.return_date < ?))
        ORDER BY t.trip_date, t.id");
    $query->execute([$userId, $userId, $startDate, $endDate, $startDate, $endDate]);
    $trips = $query->fetchAll();
    if ($trips) {
        $evidenceQuery = $db->prepare("SELECT e.id, e.trip_id, e.document_id, d.original_name AS document_name, e.evidence_type, e.evidence_date, e.description, e.amount
            FROM property_trip_evidence e JOIN property_trips t ON t.id = e.trip_id LEFT JOIN property_trip_returns r ON r.trip_id = t.id
            LEFT JOIN documents d ON d.id = e.document_id WHERE t.property_id IN ($filter)
            AND ((t.trip_date >= ? AND t.trip_date < ?) OR (r.return_date >= ? AND r.return_date < ?))
            ORDER BY e.evidence_date, e.id");
        $evidenceQuery->execute([$startDate, $endDate, $startDate, $endDate]);
        $evidenceByTrip = [];
        foreach ($evidenceQuery->fetchAll() as $item) {
            $item['id'] = (int)$item['id'];
            $item['trip_id'] = (int)$item['trip_id'];
            $item['document_id'] = $item['document_id'] === null ? null : (int)$item['document_id'];
            $item['amount'] = $item['amount'] === null ? null : (float)$item['amount'];
            $evidenceByTrip[$item['trip_id']][] = $item;
        }
        foreach ($trips as &$trip) $trip['evidence'] = $evidenceByTrip[(int)$trip['id']] ?? [];
        unset($trip);
    }
    respond(['trips' => $trips]);
}

if ($path === '/trips' && $method === 'POST') {
    $input = request_data();
    $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
    $date = $input['trip_date'] ?? '';
    $returnDate = $input['return_date'] ?? '';
    $purpose = trim((string)($input['purpose'] ?? ''));
    $source = $input['distance_source'] ?? '';
    $routeProvider = $input['route_provider'] ?? null;
    $tripType = $input['trip_type'] ?? null;
    if ($tripType === null) {
        $roundTrip = filter_var($input['round_trip'] ?? true, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        $tripType = $roundTrip === null ? null : ($roundTrip ? 'round_trip' : 'outbound');
    }
    $note = trim((string)($input['distance_note'] ?? ''));
    $copyTripId = isset($input['copy_trip_id']) ? filter_var($input['copy_trip_id'], FILTER_VALIDATE_INT) : null;
    if (!$propertyId || $propertyId < 1 || !valid_date($date) || $purpose === '' || mb_strlen($purpose) > 500
        || !in_array($source, ['route', 'manual'], true) || !in_array($tripType, ['round_trip', 'outbound', 'return'], true) || mb_strlen($note) > 500
        || ($source === 'route' && !in_array($routeProvider, ['google', 'openrouteservice'], true))
        || ($source === 'manual' && $routeProvider !== null && $routeProvider !== '')
        || ($copyTripId !== null && ($copyTripId === false || $copyTripId < 1))) {
        respond(['error' => 'Bitte Wohnung, Datum, Zweck und Streckenquelle prüfen.'], 422);
    }
    require_property_access($db, $user, $propertyId, 'edit');
    $sourceTrip = null;
    if ($copyTripId !== null) {
        $sourceQuery = $db->prepare('SELECT origin_address, destination_address, outbound_km, return_km, distance_source, route_provider FROM property_trips WHERE id = ? AND property_id = ? AND user_id = ?');
        $sourceQuery->execute([$copyTripId, $propertyId, $userId]);
        $sourceTrip = $sourceQuery->fetch();
        if (!$sourceTrip) respond(['error' => 'Ausgangsfahrt nicht gefunden.'], 404);
        if ($sourceTrip['distance_source'] !== $source) respond(['error' => 'Die Streckenquelle der Ausgangsfahrt kann nicht geändert werden.'], 422);
        if ($source === 'route' && ($sourceTrip['route_provider'] ?: 'google') !== $routeProvider) respond(['error' => 'Der Routenanbieter der Ausgangsfahrt kann nicht geändert werden.'], 422);
        $addresses = ['origin_address' => $sourceTrip['origin_address'], 'address' => $sourceTrip['destination_address']];
    } else {
        $query = $db->prepare('SELECT p.address, o.origin_address FROM properties p LEFT JOIN property_travel_origins o ON o.property_id = p.id AND o.user_id = ? WHERE p.id = ?');
        $query->execute([$userId, $propertyId]);
        $addresses = $query->fetch();
        if ($source === 'route' && (!$addresses['address'] || !$addresses['origin_address'])) respond(['error' => 'Wohnungsadresse und persönliche Startadresse fehlen.'], 422);
        $addresses = ['origin_address' => $addresses['origin_address'] ?? '', 'address' => $addresses['address'] ?? ''];
    }
    if ($source === 'route') {
        if ($sourceTrip !== null) {
            $route = ['outbound_km' => (float)$sourceTrip['outbound_km'], 'return_km' => (float)$sourceTrip['return_km']];
        } else {
            $route = $_SESSION['travel_routes'][$propertyId] ?? null;
            if (!$route || $route['expires'] < time() || $route['origin_address'] !== $addresses['origin_address'] || $route['address'] !== $addresses['address'] || $route['provider'] !== $routeProvider) {
                respond(['error' => 'Bitte die Strecke für die aktuellen Adressen neu berechnen.'], 422);
            }
        }
        $outbound = $tripType === 'return' ? 0 : $route['outbound_km'];
        $return = $tripType === 'outbound' ? 0 : $route['return_km'];
        if (($tripType !== 'return' && (float)$outbound <= 0) || ($tripType !== 'outbound' && (float)$return <= 0)) {
            respond(['error' => 'Die Ausgangsfahrt enthält keine gültige Strecke für diese Fahrtart.'], 422);
        }
    } else {
        $outbound = $tripType === 'return' ? 0 : filter_var($input['outbound_km'] ?? null, FILTER_VALIDATE_FLOAT);
        $return = $tripType === 'outbound' ? 0 : filter_var($input['return_km'] ?? null, FILTER_VALIDATE_FLOAT);
        if ($note === '' || $outbound === false || $return === false || !is_finite((float)$outbound) || !is_finite((float)$return)
            || ($tripType !== 'return' && round((float)$outbound, 2) <= 0) || $outbound > 10000 || $return < 0 || $return > 10000
            || ($tripType !== 'outbound' && round((float)$return, 2) <= 0)) {
            respond(['error' => 'Manuelle Kilometer benötigen positive Strecken und eine Begründung/Quelle.'], 422);
        }
    }
    if ($tripType !== 'outbound' && $returnDate === '') $returnDate = $date;
    if (($tripType !== 'outbound' && (!valid_date($returnDate) || $returnDate < $date))
        || ($tripType === 'outbound' && $returnDate !== '' && (!valid_date($returnDate) || $returnDate < $date))) {
        respond(['error' => 'Bitte ein gültiges Rückfahrtdatum am oder nach dem Datum der Hinfahrt angeben.'], 422);
    }
    $db->beginTransaction();
    try {
        $save = $db->prepare('INSERT INTO property_trips (user_id, property_id, trip_date, purpose, origin_address, destination_address, outbound_km, return_km, distance_source, route_provider, distance_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $save->execute([$userId, $propertyId, $date, $purpose, $addresses['origin_address'], $addresses['address'], round((float)$outbound, 2), round((float)$return, 2), $source, $source === 'route' ? $routeProvider : null, $note]);
        $tripId = (int)$db->lastInsertId();
        if ($returnDate !== '') {
            $saveReturnDate = $db->prepare('INSERT INTO property_trip_returns (trip_id, return_date) VALUES (?, ?)');
            $saveReturnDate->execute([$tripId, $returnDate]);
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
    respond(['id' => $tripId], 201);
}

if (preg_match('#^/trips/(\d+)/evidence(?:/(\d+))?$#', $path, $matches) === 1 && in_array($method, ['GET', 'POST', 'PUT', 'DELETE'], true)) {
    $tripQuery = $db->prepare('SELECT property_id FROM property_trips WHERE id = ?');
    $tripQuery->execute([$matches[1]]);
    $propertyId = $tripQuery->fetchColumn();
    if ($propertyId === false) respond(['error' => 'Fahrt nicht gefunden.'], 404);
    require_property_access($db, $user, (int)$propertyId, $method === 'GET' ? 'view' : 'edit');
    $evidenceId = isset($matches[2]) ? (int)$matches[2] : null;
    if ($method === 'GET') {
        $query = $db->prepare('SELECT e.id, e.trip_id, e.document_id, d.original_name AS document_name, e.evidence_type, e.evidence_date, e.description, e.amount FROM property_trip_evidence e LEFT JOIN documents d ON d.id = e.document_id WHERE e.trip_id = ? ORDER BY e.evidence_date, e.id');
        $query->execute([$matches[1]]);
        respond(['evidence' => $query->fetchAll()]);
    }
    if ($method === 'DELETE') {
        if ($evidenceId === null) respond(['error' => 'Nachweis nicht gefunden.'], 404);
        $delete = $db->prepare('DELETE FROM property_trip_evidence WHERE id = ? AND trip_id = ?');
        $delete->execute([$evidenceId, $matches[1]]);
        if (!$delete->rowCount()) respond(['error' => 'Nachweis nicht gefunden.'], 404);
        respond(['ok' => true]);
    }
    $input = request_data();
    $type = $input['evidence_type'] ?? '';
    $date = $input['evidence_date'] ?? '';
    $description = trim((string)($input['description'] ?? ''));
    $amountInput = $input['amount'] ?? null;
    $amount = $amountInput === null || $amountInput === '' ? null : filter_var($amountInput, FILTER_VALIDATE_FLOAT);
    $documentId = isset($input['document_id']) && $input['document_id'] !== '' ? filter_var($input['document_id'], FILTER_VALIDATE_INT) : null;
    if (!in_array($type, ['receipt', 'proof'], true) || !valid_date($date) || $description === '' || mb_strlen($description) > 500
        || ($type === 'receipt' && ($amount === null || $amount === false || !is_finite((float)$amount) || $amount <= 0 || $amount > 10000000))
        || ($amount !== null && ($amount === false || !is_finite((float)$amount) || $amount <= 0 || $amount > 10000000))
        || ($documentId !== null && (!$documentId || $documentId < 1))) {
        respond(['error' => 'Bitte Belegart, Datum, Beschreibung und gegebenenfalls einen gültigen Betrag angeben.'], 422);
    }
    if ($documentId !== null) {
        $documentQuery = $db->prepare('SELECT 1 FROM documents WHERE id = ? AND property_id = ?');
        $documentQuery->execute([$documentId, $propertyId]);
        if (!$documentQuery->fetchColumn()) respond(['error' => 'Das Dokument gehört nicht zu dieser Ferienwohnung.'], 422);
    }
    if ($evidenceId !== null) {
        $save = $db->prepare('UPDATE property_trip_evidence SET document_id = ?, evidence_type = ?, evidence_date = ?, description = ?, amount = ? WHERE id = ? AND trip_id = ?');
        $save->execute([$documentId, $type, $date, $description, $amount, $evidenceId, $matches[1]]);
        if (!$save->rowCount()) {
            $exists = $db->prepare('SELECT 1 FROM property_trip_evidence WHERE id = ? AND trip_id = ?');
            $exists->execute([$evidenceId, $matches[1]]);
            if (!$exists->fetchColumn()) respond(['error' => 'Nachweis nicht gefunden.'], 404);
        }
        respond(['ok' => true]);
    }
    $save = $db->prepare('INSERT INTO property_trip_evidence (trip_id, document_id, evidence_type, evidence_date, description, amount) VALUES (?, ?, ?, ?, ?, ?)');
    $save->execute([$matches[1], $documentId, $type, $date, $description, $amount]);
    respond(['id' => (int)$db->lastInsertId()], 201);
}

if (preg_match('#^/trips/(\d+)$#', $path, $matches) === 1 && $method === 'PUT') {
    $tripQuery = $db->prepare('SELECT property_id FROM property_trips WHERE id = ?');
    $tripQuery->execute([$matches[1]]);
    $propertyId = $tripQuery->fetchColumn();
    if ($propertyId === false) respond(['error' => 'Fahrt nicht gefunden.'], 404);
    require_property_access($db, $user, (int)$propertyId, 'edit');
    $input = request_data();
    $date = $input['trip_date'] ?? '';
    $returnDate = $input['return_date'] ?? '';
    $purpose = trim((string)($input['purpose'] ?? ''));
    $tripType = $input['trip_type'] ?? '';
    $source = $input['distance_source'] ?? '';
    $note = trim((string)($input['distance_note'] ?? ''));
    $outbound = $tripType === 'return' ? 0 : filter_var($input['outbound_km'] ?? null, FILTER_VALIDATE_FLOAT);
    $return = $tripType === 'outbound' ? 0 : filter_var($input['return_km'] ?? null, FILTER_VALIDATE_FLOAT);
    if (!valid_date($date) || $purpose === '' || mb_strlen($purpose) > 500
        || !in_array($tripType, ['round_trip', 'outbound', 'return'], true)
        || !in_array($source, ['route', 'manual'], true) || mb_strlen($note) > 500
        || ($source === 'manual' && $note === '')
        || $outbound === false || $return === false || !is_finite((float)$outbound) || !is_finite((float)$return)
        || ($tripType !== 'return' && (float)$outbound <= 0) || ($tripType !== 'outbound' && (float)$return <= 0)
        || $outbound < 0 || $outbound > 10000 || $return < 0 || $return > 10000
        || ($tripType === 'outbound' ? ($returnDate !== '' && (!valid_date($returnDate) || $returnDate < $date))
            : (!valid_date($returnDate) || $returnDate < $date))) {
        respond(['error' => 'Bitte Fahrtart, Daten, Zweck und Kilometer prüfen.'], 422);
    }
    $db->beginTransaction();
    try {
        $save = $db->prepare('UPDATE property_trips SET trip_date = ?, purpose = ?, outbound_km = ?, return_km = ?, distance_source = ?, route_provider = NULL, distance_note = ? WHERE id = ?');
        $save->execute([$date, $purpose, round((float)$outbound, 2), round((float)$return, 2), $source, $note, $matches[1]]);
        if ($returnDate === '') {
            $deleteReturn = $db->prepare('DELETE FROM property_trip_returns WHERE trip_id = ?');
            $deleteReturn->execute([$matches[1]]);
        } else {
            $existingReturn = $db->prepare('SELECT 1 FROM property_trip_returns WHERE trip_id = ?');
            $existingReturn->execute([$matches[1]]);
            if ($existingReturn->fetchColumn()) {
                $saveReturn = $db->prepare('UPDATE property_trip_returns SET return_date = ? WHERE trip_id = ?');
                $saveReturn->execute([$returnDate, $matches[1]]);
            } else {
                $saveReturn = $db->prepare('INSERT INTO property_trip_returns (trip_id, return_date) VALUES (?, ?)');
                $saveReturn->execute([$matches[1], $returnDate]);
            }
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
    respond(['ok' => true]);
}

if (preg_match('#^/trips/(\d+)$#', $path, $matches) && $method === 'DELETE') {
    $query = $db->prepare('SELECT property_id FROM property_trips WHERE id = ?');
    $query->execute([$matches[1]]);
    $propertyId = $query->fetchColumn();
    if ($propertyId === false) respond(['error' => 'Fahrt nicht gefunden.'], 404);
    require_property_access($db, $user, (int)$propertyId, 'edit');
    $delete = $db->prepare('DELETE FROM property_trips WHERE id = ?');
    $delete->execute([$matches[1]]);
    respond(['ok' => true]);
}
