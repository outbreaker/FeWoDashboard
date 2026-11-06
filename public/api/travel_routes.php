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
    unset($_SESSION['travel_routes'][$propertyId]);
    try {
        $route = calculate_property_route($addresses['origin_address'], $addresses['address']);
    } catch (RuntimeException $error) {
        respond(['error' => $error->getMessage()], 502);
    }
    $_SESSION['travel_routes'][$propertyId] = [...$route, ...$addresses, 'expires' => time() + 1800];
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
    $query = $db->prepare("SELECT t.id, t.property_id, p.name AS property_name, t.trip_date, t.purpose, t.outbound_km, t.return_km, t.distance_source, t.distance_note FROM property_trips t JOIN properties p ON p.id = t.property_id WHERE t.property_id IN ($filter) AND t.trip_date >= ? AND t.trip_date < ? ORDER BY t.trip_date, t.id");
    $query->execute([sprintf('%04d-01-01', $year), sprintf('%04d-01-01', $year + 1)]);
    respond(['trips' => $query->fetchAll()]);
}

if ($path === '/trips' && $method === 'POST') {
    $input = request_data();
    $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
    $date = $input['trip_date'] ?? '';
    $purpose = trim((string)($input['purpose'] ?? ''));
    $source = $input['distance_source'] ?? '';
    $tripType = $input['trip_type'] ?? null;
    if ($tripType === null) {
        $roundTrip = filter_var($input['round_trip'] ?? true, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        $tripType = $roundTrip === null ? null : ($roundTrip ? 'round_trip' : 'outbound');
    }
    $note = trim((string)($input['distance_note'] ?? ''));
    if (!$propertyId || $propertyId < 1 || !valid_date($date) || $purpose === '' || mb_strlen($purpose) > 500
        || !in_array($source, ['route', 'manual'], true) || !in_array($tripType, ['round_trip', 'outbound', 'return'], true) || mb_strlen($note) > 500) {
        respond(['error' => 'Bitte Wohnung, Datum, Zweck und Streckenquelle prüfen.'], 422);
    }
    require_property_access($db, $user, $propertyId, 'edit');
    $query = $db->prepare('SELECT p.address, o.origin_address FROM properties p LEFT JOIN property_travel_origins o ON o.property_id = p.id AND o.user_id = ? WHERE p.id = ?');
    $query->execute([$userId, $propertyId]);
    $addresses = $query->fetch();
    if (!$addresses['address'] || !$addresses['origin_address']) respond(['error' => 'Wohnungsadresse und persönliche Startadresse fehlen.'], 422);
    if ($source === 'route') {
        $route = $_SESSION['travel_routes'][$propertyId] ?? null;
        if (!$route || $route['expires'] < time() || $route['origin_address'] !== $addresses['origin_address'] || $route['address'] !== $addresses['address']) {
            respond(['error' => 'Bitte die Strecke für die aktuellen Adressen neu berechnen.'], 422);
        }
        $outbound = $tripType === 'return' ? 0 : $route['outbound_km'];
        $return = $tripType === 'outbound' ? 0 : $route['return_km'];
    } else {
        $outbound = $tripType === 'return' ? 0 : filter_var($input['outbound_km'] ?? null, FILTER_VALIDATE_FLOAT);
        $return = $tripType === 'outbound' ? 0 : filter_var($input['return_km'] ?? null, FILTER_VALIDATE_FLOAT);
        if ($note === '' || $outbound === false || $return === false || !is_finite((float)$outbound) || !is_finite((float)$return)
            || ($tripType !== 'return' && round((float)$outbound, 2) <= 0) || $outbound > 10000 || $return < 0 || $return > 10000
            || ($tripType !== 'outbound' && round((float)$return, 2) <= 0)) {
            respond(['error' => 'Manuelle Kilometer benötigen positive Strecken und eine Begründung/Quelle.'], 422);
        }
    }
    $save = $db->prepare('INSERT INTO property_trips (user_id, property_id, trip_date, purpose, origin_address, destination_address, outbound_km, return_km, distance_source, distance_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $save->execute([$userId, $propertyId, $date, $purpose, $addresses['origin_address'], $addresses['address'], round((float)$outbound, 2), round((float)$return, 2), $source, $note]);
    respond(['id' => (int)$db->lastInsertId()], 201);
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
