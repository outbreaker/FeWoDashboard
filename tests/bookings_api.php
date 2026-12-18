<?php
declare(strict_types=1);

$directory = sys_get_temp_dir() . '/fewo-bookings-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
mkdir($directory . '/sessions', 0700);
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
        (1, 'owner@example.test', '', 'Owner', 'active'), (2, 'viewer@example.test', '', 'Viewer', 'active')");
    $db->exec("INSERT INTO tenants (id, name, created_by) VALUES (1, 'Shared', 1), (2, 'Private', 1)");
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (1, 1, 'owner'), (2, 1, 'owner'), (1, 2, 'viewer')");
    $db->exec("INSERT INTO properties (id, user_id, tenant_id, name) VALUES (1, 1, 1, 'Shared'), (2, 1, 2, 'Private')");
    $db->exec("INSERT INTO bookings (id, user_id, property_id, booking_number, arrival, departure) VALUES
        (1, 1, 1, 'BOOKING-1', '2026-11-10', '2026-11-12'), (2, 1, 2, 'BOOKING-2', '2026-11-15', '2026-11-17')");
    ini_set('session.save_path', $directory . '/sessions');
    foreach (['bookings-owner' => 1, 'bookings-viewer' => 2] as $session => $userId) {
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
        [PHP_BINARY, '-d', 'session.save_path=' . $directory, '-S', $address, __DIR__ . '/../public/api/index.php'],
        [0 => ['pipe', 'r'], 1 => ['file', $directory . '/server.log', 'a'], 2 => ['file', $directory . '/server.log', 'a']],
        $pipes, null,
        array_merge(getenv(), ['DB_DRIVER' => 'sqlite', 'DB_DATABASE' => $directory . '/database.sqlite', 'APP_STORAGE_PATH' => $directory, 'XDEBUG_MODE' => 'off'])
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
    $request = static function (string $path, int $status = 200, string $method = 'GET', string $session = 'bookings-owner', string $csrf = 'fixture-csrf', ?array $body = null) use ($address): array {
        $context = stream_context_create(['http' => [
            'header' => "Cookie: PHPSESSID=$session\r\nContent-Type: application/json\r\nX-CSRF-Token: $csrf\r\n",
            'method' => $method, 'content' => $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR), 'timeout' => 10, 'ignore_errors' => true,
        ]]);
        $response = file_get_contents('http://' . $address . '/api' . $path, false, $context);
        $headers = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : $http_response_header;
        if ($response === false || !str_contains($headers[0] ?? '', " $status ")) {
            throw new RuntimeException("Unexpected response for $path: " . ($headers[0] ?? 'none') . ' ' . $response);
        }
        return json_decode($response, true, 512, JSON_THROW_ON_ERROR);
    };
    $equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
        if ($actual !== $expected) throw new RuntimeException("$label: expected " . json_encode($expected) . ', got ' . json_encode($actual));
        $checks++;
    };
    $manualBooking = ['property_id' => 1, 'booking_number' => 'MANUAL-1', 'arrival' => '2026-12-10', 'departure' => '2026-12-12', 'guest_name' => 'Direct guest', 'platform' => 'Direktbuchung', 'amount' => 250, 'fees' => 0, 'payout' => 250];
    $equal('Manual booking can be saved through import API', $request('/bookings/import', 200, 'POST', body: ['bookings' => [$manualBooking]]), ['inserted' => 1, 'duplicates' => 0]);
    $equal('Manually saved booking appears in list', count($request('/bookings?property_id=1')['bookings']), 2);
    $equal('Duplicate manual booking is not inserted twice', $request('/bookings/import', 200, 'POST', body: ['bookings' => [$manualBooking]]), ['inserted' => 0, 'duplicates' => 1]);
    $overlappingBooking = ['property_id' => 1, 'booking_number' => 'OVERLAP-1', 'arrival' => '2026-12-11', 'departure' => '2026-12-13', 'guest_name' => 'Overlap guest', 'platform' => 'Direktbuchung', 'amount' => 200, 'fees' => 0, 'payout' => 200];
    $overlapError = $request('/bookings/import', 409, 'POST', body: ['bookings' => [$overlappingBooking]]);
    $equal('Overlapping booking is rejected with the conflicting booking in the message', str_contains($overlapError['error'] ?? '', 'MANUAL-1'), true);
    $equal('Rejected overlapping booking is not inserted', count($request('/bookings?property_id=1')['bookings']), 2);
    $adjacentBooking = ['property_id' => 1, 'booking_number' => 'ADJACENT-1', 'arrival' => '2026-12-12', 'departure' => '2026-12-14', 'guest_name' => 'Next guest', 'platform' => 'Direktbuchung', 'amount' => 200, 'fees' => 0, 'payout' => 200];
    $equal('Arrival on the previous departure day is allowed', $request('/bookings/import', 200, 'POST', body: ['bookings' => [$adjacentBooking]]), ['inserted' => 1, 'duplicates' => 0]);
    $batchConflict = [
        ['property_id' => 1, 'booking_number' => 'BATCH-1', 'arrival' => '2027-01-10', 'departure' => '2027-01-12', 'amount' => 100, 'fees' => 0, 'payout' => 100],
        ['property_id' => 1, 'booking_number' => 'BATCH-2', 'arrival' => '2027-01-11', 'departure' => '2027-01-13', 'amount' => 100, 'fees' => 0, 'payout' => 100],
    ];
    $request('/bookings/import', 409, 'POST', body: ['bookings' => $batchConflict]);
    $equal('Conflicting rows inside one import roll back the whole import', count($request('/bookings?property_id=1')['bookings']), 3);
    $otherPropertyBooking = ['property_id' => 2, 'booking_number' => 'OTHER-1', 'arrival' => '2026-12-10', 'departure' => '2026-12-12', 'amount' => 100, 'fees' => 0, 'payout' => 100];
    $equal('Same period on another property is allowed', $request('/bookings/import', 200, 'POST', body: ['bookings' => [$otherPropertyBooking]]), ['inserted' => 1, 'duplicates' => 0]);
    $largeImport = [];
    for ($index = 0; $index < 501; $index++) {
        $arrival = (new DateTimeImmutable('2030-01-01'))->modify("+{$index} days");
        $largeImport[] = ['property_id' => 1, 'booking_number' => 'LARGE-' . $index, 'arrival' => $arrival->format('Y-m-d'), 'departure' => $arrival->modify('+1 day')->format('Y-m-d'), 'amount' => 100, 'fees' => 0, 'payout' => 100];
    }
    $equal('Import with more than 500 rows works in one request', $request('/bookings/import', 200, 'POST', body: ['bookings' => $largeImport]), ['inserted' => 501, 'duplicates' => 0]);
    $largeConflictImport = [];
    for ($index = 0; $index < 500; $index++) {
        $arrival = (new DateTimeImmutable('2035-01-01'))->modify("+{$index} days");
        $largeConflictImport[] = ['property_id' => 1, 'booking_number' => 'LARGE-CONFLICT-' . $index, 'arrival' => $arrival->format('Y-m-d'), 'departure' => $arrival->modify('+1 day')->format('Y-m-d'), 'amount' => 100, 'fees' => 0, 'payout' => 100];
    }
    $largeConflictImport[] = $overlappingBooking;
    $request('/bookings/import', 409, 'POST', body: ['bookings' => $largeConflictImport]);
    $equal('Conflict in a large import rolls back the whole file', count($request('/bookings?property_id=1')['bookings']), 504);
    $manualId = null;
    foreach ($request('/bookings?property_id=1')['bookings'] as $row) {
        if ($row['booking_number'] === 'MANUAL-1') $manualId = (int)$row['id'];
    }
    $edit = ['property_id' => 1, 'booking_number' => 'MANUAL-1', 'arrival' => '2026-12-10', 'departure' => '2026-12-12', 'guest_name' => 'Edited guest', 'platform' => 'Direktbuchung', 'amount' => 275, 'fees' => 5, 'payout' => 270];
    $edited = $request('/bookings/' . $manualId, 200, 'PUT', body: $edit);
    $equal('Booking edit keeps its own period and updates fields', [$edited['booking']['guest_name'], (float)$edited['booking']['amount']], ['Edited guest', 275.0]);
    $request('/bookings/' . $manualId, 409, 'PUT', body: [...$edit, 'departure' => '2026-12-13']);
    $unchanged = null;
    foreach ($request('/bookings?property_id=1')['bookings'] as $row) {
        if ((int)$row['id'] === $manualId) $unchanged = $row;
    }
    $equal('Overlapping edit is rejected and leaves the booking unchanged', $unchanged['departure'] ?? null, '2026-12-12');
    $request('/bookings/' . $manualId, 409, 'PUT', body: [...$edit, 'booking_number' => 'ADJACENT-1']);
    $request('/bookings/' . $manualId, 422, 'PUT', body: [...$edit, 'departure' => '2026-12-10']);
    $request('/bookings/' . $manualId, 403, 'PUT', 'bookings-viewer', body: $edit);
    $request('/bookings/999999999', 404, 'PUT', body: $edit);
    $request('/bookings/' . $manualId, 409, 'PUT', body: [...$edit, 'property_id' => 2]);
    $moved = $request('/bookings/' . $manualId, 200, 'PUT', body: [...$edit, 'property_id' => 2, 'arrival' => '2027-02-01', 'departure' => '2027-02-03']);
    $equal('Booking can move to another editable property', (int)$moved['booking']['property_id'], 2);
    $request('/bookings/' . $manualId, 200, 'PUT', body: $edit);
    $equal('Viewer can see shared bookings', count($request('/bookings?property_id=1', session: 'bookings-viewer')['bookings']), 504);
    $request('/bookings/1', 403, 'DELETE', 'bookings-viewer');
    $request('/bookings/2', 403, 'DELETE', 'bookings-viewer');
    $request('/bookings/1', 403, 'DELETE', csrf: 'invalid');
    $equal('Delete removes booking', $request('/bookings/1', 200, 'DELETE'), ['ok' => true]);
    $equal('Removed booking no longer appears in list', count($request('/bookings')['bookings']), 505);
    $request('/bookings/1', 404, 'DELETE');
    // Status: stornieren gibt Zeitraum frei, Reaktivieren bei Belegung 409, Löschen bleibt.
    $cancelled = $request('/bookings/' . $manualId, 200, 'PUT', body: [...$edit, 'status' => 'cancelled']);
    $equal('Cancel sets status', $cancelled['booking']['status'] ?? null, 'cancelled');
    $replacement = ['property_id' => 1, 'booking_number' => 'REPLACEMENT-1', 'arrival' => '2026-12-10', 'departure' => '2026-12-12', 'amount' => 100, 'fees' => 0, 'payout' => 100];
    $equal('Cancelled period can be rebooked', $request('/bookings/import', 200, 'POST', body: ['bookings' => [$replacement]]), ['inserted' => 1, 'duplicates' => 0]);
    $request('/bookings/' . $manualId, 409, 'PUT', body: [...$edit, 'status' => 'active']);
    $equal('Cancelled booking absent from calendar', count(array_filter($request('/calendar?property_id=1&year=2026&month=12')['bookings'], static fn($row) => $row['booking_number'] === 'MANUAL-1')), 0);
    $tax = $request('/tax/euer?property_id=1&year=2026');
    $equal('Cancelled booking absent from tax booking list', count(array_filter($tax['bookings'], static fn($row) => ($row['booking_number'] ?? '') === 'MANUAL-1')), 0);
    $equal('Cancelled booking absent from tax occupancy', $tax['occupancy']['monthly'][11]['rented_days'], 4);
    $request('/bookings/' . $manualId, 422, 'PUT', body: [...$edit, 'status' => 'bogus']);
    $equal('Cancelled booking can still be deleted', $request('/bookings/' . $manualId, 200, 'DELETE'), ['ok' => true]);
    fwrite(STDOUT, "$checks booking API regression checks passed.\n");
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db = null;
    $files = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($files as $file) {
        $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
    }
    rmdir($directory);
}
