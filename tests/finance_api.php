<?php
declare(strict_types=1);

require __DIR__ . '/../public/api/bootstrap.php';
require __DIR__ . '/../public/api/finance_helpers.php';
require __DIR__ . '/../public/api/travel_helpers.php';

$directory = sys_get_temp_dir() . '/fewo-finance-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
$server = null;
$db = null;
$checks = 0;
try {
    $db = new PDO('sqlite:' . $directory . '/database.sqlite');
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $month = date('Y-m');
    $date = $month . '-01';
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        if (basename($migration) === '028_loan_optional_start_date.sqlite.sql') {
            $db->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES (900, 'migration@example.test', '', 'Migration', 'active')");
            $db->exec("INSERT INTO tenants (id, name, created_by) VALUES (900, 'Migration tenant', 900)");
            $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (900, 900, 'owner')");
            $db->exec("INSERT INTO properties (id, user_id, tenant_id, name) VALUES (900, 900, 900, 'Migration property')");
            $db->exec("INSERT INTO loans (id, user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, start_date) VALUES (900, 900, 900, 'Migration bank', 1000, 2, 1, 120, '$month-01')");
            $db->exec("INSERT INTO loan_extra_payments (id, user_id, loan_id, payment_date, amount) VALUES (900, 900, 900, '$month-15', 100)");
        }
        if (basename($migration) === '031_transaction_labels.sqlite.sql') {
            $db->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES (900, 'labels-migration@example.test', '', 'Migration', 'active')");
            $db->exec("INSERT INTO tenants (id, name, created_by) VALUES (900, 'Migration tenant', 900)");
            $db->exec("INSERT INTO properties (id, user_id, tenant_id, name) VALUES (900, 900, 900, 'Migration property')");
            $db->exec("INSERT INTO transactions (id, user_id, property_id, kind, category, amount, transaction_date, label) VALUES
                (900, 900, 900, 'expense', 'Migration', 1, '$date', '  Existing label  '),
                (901, 900, 900, 'expense', 'Migration', 1, '$date', '   ')");
        }
        $db->exec((string)file_get_contents($migration));
        if (basename($migration) === '031_transaction_labels.sqlite.sql') {
            if ($db->query('SELECT label FROM transaction_labels WHERE transaction_id = 900')->fetchColumn() !== 'Existing label'
                || $db->query('SELECT label FROM transactions WHERE id = 900')->fetchColumn() !== 'Existing label'
                || (int)$db->query('SELECT COUNT(*) FROM transaction_labels WHERE transaction_id = 901')->fetchColumn() !== 0) {
                throw new RuntimeException('Label migration did not backfill and trim legacy labels');
            }
            $checks++;
            $db->exec('PRAGMA foreign_keys = ON');
            $db->exec('DELETE FROM properties WHERE id = 900');
            if ((int)$db->query('SELECT COUNT(*) FROM transaction_labels')->fetchColumn() !== 0) {
                throw new RuntimeException('Deleting a property did not cascade transaction labels');
            }
            $checks++;
            $db->exec('DELETE FROM tenants WHERE id = 900');
            $db->exec('DELETE FROM users WHERE id = 900');
            foreach (['transactions', 'properties', 'tenants', 'users'] as $table) {
                $db->exec("UPDATE sqlite_sequence SET seq = COALESCE((SELECT MAX(id) FROM $table), 0) WHERE name = '$table'");
            }
        }
        if (basename($migration) === '028_loan_optional_start_date.sqlite.sql') {
            $preservedLoan = $db->query('SELECT start_date FROM loans WHERE id = 900')->fetchColumn();
            if ($preservedLoan !== $month . '-01' || (int)$db->query('SELECT COUNT(*) FROM loan_extra_payments WHERE id = 900 AND loan_id = 900')->fetchColumn() !== 1) {
                throw new RuntimeException('Loan migration did not preserve existing loan data');
            }
            $db->exec('DELETE FROM loan_extra_payments WHERE loan_id = 900');
            $db->exec('DELETE FROM loans WHERE id = 900');
            $db->exec('DELETE FROM properties WHERE id = 900');
            $db->exec('DELETE FROM tenant_memberships WHERE tenant_id = 900');
            $db->exec('DELETE FROM tenants WHERE id = 900');
            $db->exec('DELETE FROM users WHERE id = 900');
            foreach (['loan_extra_payments', 'loans', 'properties', 'tenants', 'users'] as $table) {
                $db->exec("UPDATE sqlite_sequence SET seq = COALESCE((SELECT MAX(id) FROM $table), 0) WHERE name = '$table'");
            }
        }
    }
    $db->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES
        (1, 'fixture@example.test', '', 'Fixture', 'active'), (2, 'other@example.test', '', 'Other', 'active'),
        (3, 'editor@example.test', '', 'Editor', 'active'), (4, 'viewer@example.test', '', 'Viewer', 'active')");
    $db->exec("INSERT INTO tenants (id, name, created_by) VALUES (1, 'Fixture tenant', 1), (2, 'Private tenant', 2)");
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (1, 1, 'owner'), (2, 2, 'owner'), (1, 3, 'user'), (1, 4, 'viewer')");
    $db->exec("INSERT INTO properties (id, user_id, tenant_id, name) VALUES (1, 1, 1, 'First'), (2, 1, 1, 'Second'), (3, 2, 2, 'Private')");
    $db->exec("INSERT INTO loans (user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date) VALUES (1, 1, 'Fixture bank', 100000, 0, 0, 120, 1400, '$date'), (2, 3, 'Private bank', 100000, 0, 0, 120, 9999, '$date')");
    $db->exec("INSERT INTO recurring_expenses (user_id, property_id, category, amount, interval_months, start_date) VALUES (1, 1, 'Electricity', 50, 1, '$date')");
    $db->exec("INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date) VALUES (1, 1, 'income', 'Rent', 1300, '$date'), (1, 1, 'expense', 'Repair', 50, '$date'), (1, 2, 'income', 'Rent', 300, '$date'), (1, 2, 'expense', 'Repair', 100, '$date'), (2, 3, 'income', 'Rent', 9999, '$date')");

    ini_set('session.save_path', $directory);
    session_id('finance-regression');
    session_start();
    $_SESSION['user'] = ['id' => 1];
    $_SESSION['csrf'] = 'fixture-csrf';
    session_write_close();
    session_id('finance-editor');
    session_start();
    $_SESSION['user'] = ['id' => 3];
    $_SESSION['csrf'] = 'fixture-csrf';
    session_write_close();
    session_id('finance-viewer');
    session_start();
    $_SESSION['user'] = ['id' => 4];
    $_SESSION['csrf'] = 'fixture-csrf';
    session_write_close();

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    if ($socket === false) {
        throw new RuntimeException($error);
    }
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $server = proc_open(
        [PHP_BINARY, '-d', 'session.save_path=' . $directory, '-S', $address, __DIR__ . '/../public/api/index.php'],
        [0 => ['pipe', 'r'], 1 => ['file', $directory . '/server.log', 'a'], 2 => ['file', $directory . '/server.log', 'a']],
        $pipes,
        null,
        array_merge(getenv(), ['DB_DRIVER' => 'sqlite', 'DB_DATABASE' => $directory . '/database.sqlite', 'XDEBUG_MODE' => 'off', 'FEWODASHBOARD_CONFIG' => $directory . '/missing-config.php', 'GOOGLE_MAPS_API_KEY' => '', 'OPENROUTESERVICE_API_KEY' => '', 'VAPID_PUBLIC_KEY' => '', 'VAPID_PRIVATE_KEY' => '', 'VAPID_SUBJECT' => ''])
    );
    if (!is_resource($server)) {
        throw new RuntimeException('Could not start API server');
    }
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
    if (!$ready) {
        throw new RuntimeException('API server did not become ready');
    }
    $request = static function (string $path, int $expectedStatus = 200, string $method = 'GET', ?array $body = null, string $session = 'finance-regression', bool $csv = false) use ($address): array {
        $context = stream_context_create(['http' => [
            'header' => "Cookie: PHPSESSID=$session\r\nContent-Type: application/json\r\nX-CSRF-Token: fixture-csrf\r\n",
            'method' => $method, 'content' => $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR),
            'timeout' => 5, 'ignore_errors' => true,
        ]]);
        $response = file_get_contents('http://' . $address . '/api' . $path, false, $context);
        if ($response === false) {
            throw new RuntimeException('API request failed: ' . $path);
        }
        $headers = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : $http_response_header;
        if (!str_contains($headers[0] ?? '', " $expectedStatus ")) {
            throw new RuntimeException('Unexpected HTTP status for ' . $path . ': ' . ($headers[0] ?? 'none') . ' ' . $response);
        }
        if ($csv) {
            $stream = fopen('php://memory', 'w+');
            fwrite($stream, $response);
            rewind($stream);
            $rows = [];
            while (($row = fgetcsv($stream, separator: ';')) !== false) {
                $rows[] = $row;
            }
            fclose($stream);
            return $rows;
        }
        return json_decode($response, true, 512, JSON_THROW_ON_ERROR);
    };
    $equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
        if ($actual != $expected) {
            throw new RuntimeException($label . ': expected ' . json_encode($expected) . ', got ' . json_encode($actual));
        }
        $checks++;
    };
    $equal('Push config is disabled without VAPID credentials', $request('/push/config'), ['enabled' => false, 'public_key' => null]);
    $equal('Push subscriptions fail closed when VAPID is not configured', $request('/push/subscription', 503, 'POST', []), ['error' => 'Push-Benachrichtigungen sind nicht konfiguriert.']);
    foreach (['/transactions/1', '/loans/1', '/documents/1', '/tax/euer/unknown'] as $path) {
        $equal('Unsupported route falls through to the common 404', $request($path, 404), ['error' => 'Endpunkt nicht gefunden.']);
    }
    $equal('Tax profile requires a selected tenant', $request('/tax/profile', 422), ['error' => 'Bitte wählen Sie zuerst einen Mandanten aus.']);
    $taxSetting = ['property_id' => 1, 'annual_amount' => 120, 'interval_months' => 3, 'next_due' => $date];
    $equal('Viewer cannot change property tax settings', $request('/property-tax', 403, 'POST', $taxSetting, 'finance-viewer'), ['error' => 'Für diese Ferienwohnung wurde nur Lesezugriff erteilt.']);
    $equal('Property tax settings reject foreign properties', $request('/property-tax', 403, 'POST', [...$taxSetting, 'property_id' => 3]), ['error' => 'Keine Berechtigung für diesen Mandanten.']);
    $equal('Rejected property tax changes are not persisted', (int)$db->query('SELECT COUNT(*) FROM property_tax_settings')->fetchColumn(), 0);
    // Issue #208: Grundsteuerzahlungen bearbeiten, Rechte wie beim Anlegen.
    $taxPaymentId = $request('/property-tax/payments', 201, 'POST', ['property_id' => 1, 'payment_date' => '2020-01-01', 'amount' => 42, 'description' => 'Grundsteuer Test'])['id'];
    $equal('Viewer cannot edit property tax payments', $request("/property-tax/payments/$taxPaymentId", 403, 'PUT', ['property_id' => 1, 'payment_date' => '2020-01-01', 'amount' => 43, 'description' => 'Grundsteuer Test'], 'finance-viewer'), ['error' => 'Für diese Ferienwohnung wurde nur Lesezugriff erteilt.']);
    $equal('Property tax payment edit is persisted', $request("/property-tax/payments/$taxPaymentId", 200, 'PUT', ['property_id' => 1, 'payment_date' => '2020-01-01', 'amount' => 43.5, 'description' => 'Grundsteuer korrigiert']), ['ok' => true]);
    $equal('Edited property tax payment is listed with new amount', (float)$db->query("SELECT amount FROM property_tax_payments WHERE id = $taxPaymentId")->fetchColumn(), 43.5);
    $equal('Unknown property tax payment edit is a 404', $request('/property-tax/payments/999999', 404, 'PUT', ['property_id' => 1, 'payment_date' => '2020-01-01', 'amount' => 1, 'description' => 'x']), ['error' => 'Grundsteuerzahlung nicht gefunden.']);
    $equal('Analytics rejects invalid grouping', $request('/analytics?group=invalid', 422), ['error' => 'Ungültige Zeitgruppierung.']);
    $equal('Forecast rejects invalid horizon', $request('/forecast?years=0', 422), ['error' => 'Bitte wählen Sie einen Prognosezeitraum zwischen einem und fünf Jahren.']);
    $monthEnd = date('Y-m-t');
    $futureFixedId = $request('/recurring-expenses', 201, 'POST', ['property_id' => 1, 'category' => 'Future fixed', 'amount' => 25, 'interval_months' => 1, 'start_date' => $monthEnd])['id'];
    $currentChart = $request("/analytics?property_id=1&from=$date&to=" . date('Y-m-d') . '&group=month');
    $equal('Current chart month includes fixed costs due later this month', [$currentChart['points'][0]['income'], $currentChart['points'][0]['expense']], [1300.0, 1525.0]);
    $forecast = $request('/forecast?property_id=1&method=average&years=3');
    $remainingMonths = 12 - (int)date('n');
    $equal('Forecast history starts at first booking without zero padding', [$forecast['history_months'], $forecast['history_from']], [1, $month]);
    $equal('Forecast horizon ends in December of the last table year', [count($forecast['forecast']), end($forecast['forecast'])['period']], [$remainingMonths + 24, ((int)date('Y') + 2) . '-12']);
    $equal('Forecast month uses active-month average plus fixed costs', [$forecast['forecast'][0]['income'], $forecast['forecast'][0]['expense']], [1300.0, 1475.0]);
    $equal('Current-year forecast includes booked amounts and fixed costs to date', [$forecast['annual_forecast'][0]['income'], $forecast['annual_forecast'][0]['expense']], [1300.0 * ($remainingMonths + 1), 50.0 + 1475.0 * ($remainingMonths + 1)]);
    $equal('Future-year forecast includes twelve fixed-cost months', [$forecast['annual_forecast'][1]['income'], $forecast['annual_forecast'][1]['expense']], [15600.0, 17700.0]);
    $oneYearForecast = $request('/forecast?property_id=1&method=average&years=1');
    $equal('One-year forecast stays within the current year', [count($oneYearForecast['forecast']), count($oneYearForecast['annual_forecast'])], [$remainingMonths, 1]);
    $fixedYearMonths = 13 - (int)date('n');
    $earlyDashboard = $request('/dashboard?property_id=1');
    $equal('Yearly fixed-cost split is exposed for the KPI explanation', [$earlyDashboard['totals']['expense_loans_year'], $earlyDashboard['totals']['expense_recurring_year']], [1400.0 * $fixedYearMonths, 75.0 * $fixedYearMonths]);
    $request("/recurring-expenses/$futureFixedId", 200, 'DELETE');
    $earlyExtraLoanId = $request('/loans', 201, 'POST', ['property_id' => 2, 'bank' => 'Early extra bank', 'principal' => 1000, 'interest_rate' => 0, 'monthly_payment' => 10, 'term_months' => 12, 'start_date' => date('Y-m-01', strtotime('first day of next month'))])['id'];
    $request("/loans/$earlyExtraLoanId/extra-payments", 201, 'POST', ['payment_date' => $date, 'amount' => 100]);
    $request("/loans/$earlyExtraLoanId/extra-payments", 201, 'POST', ['payment_date' => $monthEnd, 'amount' => 50]);
    $earlyExtraLoan = array_values(array_filter($request('/loans?property_id=2')['loans'], static fn(array $loan): bool => (int)$loan['id'] === $earlyExtraLoanId))[0];
    $equal('Special repayment before repayment start is scheduled and reduces balance', [$earlyExtraLoan['schedule'][0]['date'], $earlyExtraLoan['schedule'][0]['extra_payment'], $earlyExtraLoan['schedule'][0]['balance'], $earlyExtraLoan['remaining_balance']], [$date, 100.0, 900.0, 730.0]);
    $earlyExtraTax = $request('/tax/euer?property_id=2&year=' . date('Y'));
    $equal('Special repayment before repayment start appears in tax loan month', $earlyExtraTax['loan_monthly'][(int)date('n') - 1]['extra_payment'], 150.0);
    $earlyExtraChart = $request('/analytics?property_id=2&from=' . $month . '-02&to=' . $monthEnd . '&group=month');
    $equal('Multiple early special repayments keep their own dates in fixed costs', $earlyExtraChart['points'][0]['expense'] ?? 0, 50.0);
    $request("/loans/$earlyExtraLoanId", 200, 'DELETE');
    $loanInput = ['bank' => 'Updated bank', 'principal' => 100000, 'interest_rate' => 0, 'monthly_payment' => 1400, 'term_months' => 120, 'start_date' => $date];
    $equal('Loan can be edited', $request('/loans/1', 200, 'PUT', $loanInput), ['ok' => true]);
    $invalidLoan = $request('/loans', 422, 'POST', [
        'property_id' => 1, 'bank' => '', 'principal' => 0, 'interest_rate' => 101,
        'repayment_rate' => 0, 'term_months' => 601,
    ]);
    $equal('Loan validation identifies invalid fields', array_keys($invalidLoan['fields']), ['bank', 'principal', 'interest_rate', 'repayment_rate', 'term_months']);
    $invalidFixedPayment = $request('/loans', 422, 'POST', [
        'property_id' => 1, 'bank' => 'Fixed payment test', 'principal' => 1000,
        'interest_rate' => 3, 'monthly_payment' => 2, 'term_months' => 120,
    ]);
    $equal('Loan validation identifies an insufficient fixed payment', array_keys($invalidFixedPayment['fields']), ['monthly_payment']);
    $invalidFixedTerm = $request('/loans', 422, 'POST', [
        'property_id' => 1, 'bank' => 'Fixed payment test', 'principal' => 1000,
        'interest_rate' => 0, 'monthly_payment' => 100,
    ]);
    $equal('Fixed-payment loan requires a term', array_keys($invalidFixedTerm['fields']), ['term_months']);
    $slowFixedLoanId = $request('/loans', 201, 'POST', [
        'property_id' => 1, 'bank' => 'Refinancing test', 'principal' => 100000,
        'interest_rate' => 12, 'monthly_payment' => 1001, 'term_months' => 120, 'start_date' => $date,
    ])['id'];
    $slowFixedLoan = array_values(array_filter($request('/loans?property_id=1')['loans'], static fn(array $loan): bool => (int)$loan['id'] === $slowFixedLoanId))[0];
    $equal('Fixed-payment loan accepts refinancing at maturity', [count($slowFixedLoan['schedule']), (int)$slowFixedLoan['term_months'], (float)$slowFixedLoan['remaining_balance'] > 0], [120, 120, true]);
    $request("/loans/$slowFixedLoanId", 200, 'DELETE');
    $pendingLoanId = $request('/loans', 201, 'POST', ['property_id' => 1, ...$loanInput, 'bank' => 'Pending bank', 'start_date' => null])['id'];
    $pendingLoans = $request('/loans?property_id=1')['loans'];
    $pendingLoan = array_values(array_filter($pendingLoans, static fn(array $loan): bool => (int)$loan['id'] === $pendingLoanId))[0];
    $equal('Loan can be created without a repayment start', [$pendingLoan['start_date'], $pendingLoan['schedule'], (float)$pendingLoan['remaining_balance']], [null, [], 100000.0]);
    $equal('Repayment start can be set later', $request("/loans/$pendingLoanId", 200, 'PUT', ['property_id' => 1, ...$loanInput, 'bank' => 'Pending bank']), ['ok' => true]);
    $updatedPendingLoans = $request('/loans?property_id=1')['loans'];
    $updatedPendingLoan = array_values(array_filter($updatedPendingLoans, static fn(array $loan): bool => (int)$loan['id'] === $pendingLoanId))[0];
    $equal('Setting repayment start generates its schedule', $updatedPendingLoan['schedule'][0]['date'], $date);
    $request("/loans/$pendingLoanId", 422, 'PUT', [...$loanInput, 'start_date' => 'not-a-date']);
    $equal('Loan can be deleted after repayment start is set', $request("/loans/$pendingLoanId", 200, 'DELETE'), ['ok' => true]);
    $request('/loans/1', 403, 'PUT', $loanInput, 'finance-viewer');
    $request('/loans/1/close', 403, 'POST', ['closed_on' => date('Y-m-d', strtotime('+2 months')), 'close_reason' => 'refinancing', 'amount' => 1000], 'finance-viewer');
    $request('/loans/1', 403, 'DELETE', session: 'finance-viewer');
    $closureDate = date('Y-m-d', strtotime('+2 months'));
    $equal('Loan can be closed for refinancing', $request('/loans/1/close', 200, 'POST', ['closed_on' => $closureDate, 'close_reason' => 'refinancing', 'amount' => 1000]), ['ok' => true]);
    $closedLoans = $request('/loans?property_id=1')['loans'];
    $closedLoan = array_values(array_filter($closedLoans, static fn(array $loan): bool => (int)$loan['id'] === 1))[0];
    $equal('Closed loan records refinancing status', $closedLoan['close_reason'], 'refinancing');
    $equal('Closed loan schedule stops in closure month', substr(end($closedLoan['schedule'])['date'], 0, 7), substr($closureDate, 0, 7));
    $request('/loans/1/extra-payments', 409, 'POST', ['payment_date' => $closureDate, 'amount' => 10]);
    $request('/loans/1/close', 409, 'POST', ['closed_on' => $closureDate, 'close_reason' => 'special_cancellation', 'amount' => 500]);
    $request('/loans/1', 409, 'PUT', $loanInput);
    $replacementId = $request('/loans', 201, 'POST', ['property_id' => 1, ...$loanInput, 'bank' => 'Replacement bank'])['id'];
    $extraPaymentId = $request("/loans/$replacementId/extra-payments", 201, 'POST', ['payment_date' => $date, 'amount' => 100])['id'];
    $extraPaymentInput = ['payment_date' => $date, 'amount' => 250];
    $equal('Loan extra payment can be edited', $request("/loans/$replacementId/extra-payments/$extraPaymentId", 200, 'PUT', $extraPaymentInput), ['ok' => true]);
    $updatedExtraPayment = array_values(array_filter($request('/loans?property_id=1')['loans'], static fn(array $loan): bool => (int)$loan['id'] === $replacementId))[0]['extra_payments'][0];
    $equal('Loan extra payment edit updates date and amount', [$updatedExtraPayment['payment_date'], (float)$updatedExtraPayment['amount']], [$date, 250.0]);
    $request("/loans/$replacementId/extra-payments/$extraPaymentId", 422, 'PUT', ['payment_date' => 'invalid', 'amount' => 0]);
    $request("/loans/$replacementId/extra-payments/$extraPaymentId", 403, 'PUT', $extraPaymentInput, 'finance-viewer');
    $request("/loans/1/extra-payments/$extraPaymentId", 404, 'PUT', $extraPaymentInput);
    $request("/loans/$replacementId/extra-payments/$extraPaymentId", 403, 'DELETE', session: 'finance-viewer');
    $equal('Loan extra payment can be deleted', $request("/loans/$replacementId/extra-payments/$extraPaymentId", 200, 'DELETE'), ['ok' => true]);
    $request("/loans/$replacementId/extra-payments/$extraPaymentId", 404, 'DELETE');
    $request("/loans/$replacementId/extra-payments", 201, 'POST', ['payment_date' => $date, 'amount' => 100]);
    $equal('Loan can be closed for special cancellation', $request("/loans/$replacementId/close", 200, 'POST', ['closed_on' => $closureDate, 'close_reason' => 'special_cancellation', 'amount' => 500]), ['ok' => true]);
    $replacement = array_values(array_filter($request('/loans?property_id=1')['loans'], static fn(array $loan): bool => (int)$loan['id'] === $replacementId))[0];
    $equal('Closed loan records special cancellation', $replacement['close_reason'], 'special_cancellation');
    $equal('Loan can be deleted', $request("/loans/$replacementId", 200, 'DELETE'), ['ok' => true]);
    $equal('Deleting loan cascades extra payments', (int)$db->query("SELECT COUNT(*) FROM loan_extra_payments WHERE loan_id = $replacementId")->fetchColumn(), 0);
    $request("/loans/$replacementId", 404, 'DELETE');
    $transactionId = $request('/transactions', 201, 'POST', ['property_id' => 2, 'kind' => 'expense', 'category' => 'Temporary', 'amount' => 12.34, 'transaction_date' => $date, 'label' => 'Temporär'])['id'];
    $updatedTransaction = ['property_id' => 1, 'kind' => 'income', 'category' => 'Updated income', 'amount' => 56.78, 'transaction_date' => $date, 'description' => 'Updated description', 'label' => 'Modernisierung'];
    $equal('Transaction can be edited by a tenant editor', $request("/transactions/$transactionId", 200, 'PUT', $updatedTransaction, 'finance-editor'), ['ok' => true]);
    $updatedRows = $request('/transactions?property_id=1')['transactions'];
    $updatedRow = array_values(array_filter($updatedRows, static fn(array $transaction): bool => (int)$transaction['id'] === $transactionId))[0];
    $equal('Transaction edit updates all fields including its label', [(int)$updatedRow['property_id'], $updatedRow['kind'], $updatedRow['category'], $updatedRow['label'], (float)$updatedRow['amount'], $updatedRow['transaction_date'], $updatedRow['description']], [1, 'income', 'Updated income', 'Modernisierung', 56.78, $date, 'Updated description']);
    $equal('Legacy labels are also returned as an array', $updatedRow['labels'], ['Modernisierung']);
    $equal('Finance detail identifies the original creator', $updatedRow['created_by_name'], 'Fixture');
    $editorCreatedId = $request('/transactions', 201, 'POST', ['property_id' => 1, 'kind' => 'expense', 'category' => 'Shared entry', 'amount' => 7.5, 'transaction_date' => $date], 'finance-editor')['id'];
    $editorCreated = $request("/transactions?transaction_id=$editorCreatedId", 200, 'GET', null, 'finance-editor')['transactions'][0];
    $equal('Finance detail returns the authenticated creator', $editorCreated['created_by_name'], 'Editor');
    $ownerNotifications = $request('/notifications?tenant_id=1')['notifications'];
    $editorUpdate = array_values(array_filter($ownerNotifications, static fn(array $notification): bool => (int)$notification['entity_id'] === $transactionId && $notification['action'] === 'updated'))[0] ?? null;
    $equal('Tenant notification describes an editor change', [$editorUpdate['actor_name'] ?? null, $editorUpdate['entity_type'] ?? null], ['Editor', 'transaction']);
    $request('/notifications?tenant_id=2', 403, session: 'finance-editor');
    $equal('Notification can be marked read', $request("/notifications/{$editorUpdate['id']}/read?tenant_id=1", 200, 'POST', [], 'finance-regression'), ['ok' => true]);
    $ownerNotifications = $request('/notifications?tenant_id=1')['notifications'];
    $readEditorUpdate = array_values(array_filter($ownerNotifications, static fn(array $notification): bool => (int)$notification['id'] === (int)$editorUpdate['id']))[0];
    $equal('Read status is returned to the tenant member', $readEditorUpdate['read_at'] !== null, true);
    $eventId = (int)$editorUpdate['id'];
    $request("/notifications/$eventId/read", 400, 'DELETE');
    $request("/notifications/$eventId/read?tenant_id=2", 403, 'DELETE', session: 'finance-editor');
    $request("/notifications/$eventId/read?tenant_id=1", 404, 'DELETE', session: 'finance-editor');
    $request('/notifications/999999/read?tenant_id=1', 404, 'DELETE');
    $equal('Notification can be marked unread', $request("/notifications/$eventId/read?tenant_id=1", 200, 'DELETE'), ['ok' => true]);
    $unreadEditorUpdate = array_values(array_filter($request('/notifications?tenant_id=1')['notifications'], static fn(array $notification): bool => (int)$notification['id'] === $eventId))[0];
    $equal('Unread status is returned to the tenant member', $unreadEditorUpdate['read_at'], null);
    $equal('Marking unread is repeatable', $request("/notifications/$eventId/read?tenant_id=1", 200, 'DELETE'), ['ok' => true]);
    $request("/notifications/$eventId/read?tenant_id=1", 200, 'POST', [], 'finance-viewer');
    $request("/notifications/$eventId/read?tenant_id=1", 200, 'POST', []);
    $request("/notifications/$eventId/read?tenant_id=1", 200, 'DELETE');
    $viewerEvent = array_values(array_filter($request('/notifications?tenant_id=1', 200, 'GET', null, 'finance-viewer')['notifications'], static fn(array $notification): bool => (int)$notification['id'] === $eventId))[0];
    $equal('Marking unread does not change another member’s read state', $viewerEvent['read_at'] !== null, true);
    $equal('Notification can be marked read again', $request("/notifications/$eventId/read?tenant_id=1", 200, 'POST', []), ['ok' => true]);
    $editorNotifications = $request('/notifications?tenant_id=1', 200, 'GET', null, 'finance-editor')['notifications'];
    $equal('Members do not receive their own changes', count(array_filter($editorNotifications, static fn(array $notification): bool => $notification['actor_name'] === 'Editor')), 0);
    for ($i = 0; $i < 45; $i++) {
        $db->exec("INSERT INTO audit_events (tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (1, 1, 3, 'transaction', $transactionId, 'updated')");
    }
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (2, 1, 'viewer')");
    $db->exec("INSERT INTO audit_events (tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (2, 3, 2, 'transaction', 5, 'updated')");
    $otherTenantEventId = (int)$db->lastInsertId();
    $request("/notifications/$otherTenantEventId/read?tenant_id=1", 404, 'DELETE');
    $countBefore = (int)$db->query('SELECT COUNT(*) FROM audit_events WHERE tenant_id = 1')->fetchColumn();
    $equal('Notification list is limited to 40', count($request('/notifications?tenant_id=1')['notifications']), 40);
    $request('/notifications/read-all', 400, 'POST', []);
    $request('/notifications/read-all?tenant_id=2', 403, 'POST', [], 'finance-editor');
    $equal('All tenant notifications can be marked read', $request('/notifications/read-all?tenant_id=1', 200, 'POST', []), ['ok' => true]);
    $equal('Mark all covers events beyond the visible page', (int)$db->query('SELECT COUNT(*) FROM audit_event_reads r JOIN audit_events e ON e.id = r.event_id WHERE e.tenant_id = 1 AND e.actor_user_id <> 1 AND r.user_id = 1 AND r.read_at IS NOT NULL')->fetchColumn(), $countBefore - 1);
    $equal('All visible notifications are read', count(array_filter($request('/notifications?tenant_id=1')['notifications'], static fn(array $event): bool => $event['read_at'] === null)), 0);
    $viewerNotifications = $request('/notifications?tenant_id=1', 200, 'GET', null, 'finance-viewer')['notifications'];
    $equal('Mark all does not change another member’s read state', count(array_filter($viewerNotifications, static fn(array $event): bool => $event['read_at'] === null)), 40);
    $equal('Mark all does not change another tenant’s read state', $request('/notifications?tenant_id=2')['notifications'][0]['read_at'], null);
    $equal('Mark all is repeatable', $request('/notifications/read-all?tenant_id=1', 200, 'POST', []), ['ok' => true]);
    $request('/notifications', 400, 'DELETE');
    $request('/notifications?tenant_id=2', 403, 'DELETE', session: 'finance-editor');
    $equal('Notifications can be deleted for the current member', $request('/notifications?tenant_id=1', 200, 'DELETE'), ['ok' => true]);
    $equal('Deleted notifications stay hidden beyond the visible page', $request('/notifications?tenant_id=1')['notifications'], []);
    $equal('Deleting notifications preserves shared audit events', (int)$db->query('SELECT COUNT(*) FROM audit_events WHERE tenant_id = 1')->fetchColumn(), $countBefore);
    $equal('Deleting does not hide another member’s notifications', count($request('/notifications?tenant_id=1', 200, 'GET', null, 'finance-viewer')['notifications']), 40);
    $equal('Deleting does not hide notifications from another tenant', (int)$request('/notifications?tenant_id=2')['notifications'][0]['id'], $otherTenantEventId);
    $request("/notifications/{$editorUpdate['id']}/read?tenant_id=1", 404, 'POST', []);
    $request("/notifications/{$editorUpdate['id']}/read?tenant_id=1", 404, 'DELETE');
    $request('/notifications/read-all?tenant_id=1', 200, 'POST', []);
    $equal('Mark all does not restore deleted notifications', $request('/notifications?tenant_id=1')['notifications'], []);
    $db->exec("INSERT INTO audit_events (tenant_id, property_id, actor_user_id, entity_type, entity_id, action) VALUES (1, 1, 3, 'transaction', $transactionId, 'updated')");
    $newNotifications = $request('/notifications?tenant_id=1')['notifications'];
    $equal('A later change creates a new unread notification', [count($newNotifications), $newNotifications[0]['read_at']], [1, null]);
    $request('/notifications?tenant_id=1', 200, 'DELETE');
    $equal('Repeated deletion hides new events too', $request('/notifications?tenant_id=1')['notifications'], []);
    $db->exec("DELETE FROM tenant_memberships WHERE tenant_id = 2 AND user_id = 1");
    $request("/transactions/$editorCreatedId", 200, 'DELETE', session: 'finance-editor');
    $futureLabelYear = (int)date('Y') + 1;
    $request('/transactions', 201, 'POST', ['property_id' => 1, 'kind' => 'expense', 'category' => 'Painting', 'amount' => 20, 'transaction_date' => sprintf('%04d-06-01', $futureLabelYear), 'label' => 'Modernisierung']);
    $labelRows = $request('/transactions?property_id=1')['label_totals'];
    $labelRows = array_values(array_filter($labelRows, static fn(array $row): bool => $row['label'] === 'Modernisierung'));
    $equal('Label totals subtract expenses and include values by year', array_map(static fn(array $row): array => [(int)$row['year'], (float)$row['total']], $labelRows), [[(int)date('Y'), 56.78], [$futureLabelYear, -20]]);
    $equal('Transaction list can be filtered by label', count($request('/transactions?property_id=1&label=Modernisierung')['transactions']), 2);
    $legacyUpdate = $updatedTransaction;
    unset($legacyUpdate['label']);
    $request("/transactions/$transactionId", 200, 'PUT', $legacyUpdate, 'finance-editor');
    $preservedRow = array_values(array_filter($request('/transactions?property_id=1')['transactions'], static fn(array $transaction): bool => (int)$transaction['id'] === $transactionId))[0];
    $equal('Transaction updates from older clients preserve labels', $preservedRow['label'], 'Modernisierung');
    $db->exec("UPDATE transactions SET label = 'Private label' WHERE property_id = 3");
    $db->exec("INSERT INTO transaction_labels (transaction_id, label) SELECT id, label FROM transactions WHERE property_id = 3");
    $visibleLabels = $request('/transactions')['label_totals'];
    $equal('Label totals do not expose another tenant', in_array('Private label', array_column($visibleLabels, 'label'), true), false);
    $equal('Label suggestions do not expose another tenant', in_array('Private label', $request('/transactions?property_id=1')['available_labels'], true), false);

    $multiInput = ['property_id' => 2, 'kind' => 'expense', 'category' => 'Multiple labels', 'amount' => 10, 'transaction_date' => $date,
        'label' => 'Ignored compatibility label', 'labels' => ['Renovierung', 'Förderung', 'Renovierung', '']];
    foreach (['New label', ' leading', "tab\tlabel", "non\u{00a0}breaking", ' '] as $invalidLabel) {
        $request('/transactions', 422, 'POST', [...$multiInput, 'labels' => [$invalidLabel]]);
        $request('/transactions', 422, 'POST', [...array_diff_key($multiInput, ['labels' => true]), 'label' => $invalidLabel]);
    }
    $db->exec("UPDATE transactions SET label = 'Historical label' WHERE id = 1");
    $db->exec("UPDATE transactions SET label = ' Exact ' WHERE id = 2");
    $db->exec("UPDATE transactions SET label = ' Exact ' WHERE id = 3");
    $db->exec("INSERT INTO transaction_labels (transaction_id, label, position) VALUES (1, 'Historical label', 0), (1, ' Exact ', 1), (2, ' Exact ', 0), (3, ' Exact ', 0), (3, 'Exact', 1), (5, ' Exact ', 1)");
    $historicalInput = ['property_id' => 1, 'kind' => 'income', 'category' => 'Rent', 'amount' => 1300, 'transaction_date' => $date, 'labels' => ['Historical label', ' Exact ']];
    $request('/transactions/1', 200, 'PUT', $historicalInput);
    $equal('Existing whitespace labels survive edits unchanged', $request('/transactions?transaction_id=1')['transactions'][0]['labels'], ['Historical label', ' Exact ']);
    $request('/transactions/1', 200, 'PUT', array_diff_key($historicalInput, ['labels' => true]));
    $equal('Omitting labels preserves historical whitespace labels', $request('/transactions?transaction_id=1')['transactions'][0]['labels'], ['Historical label', ' Exact ']);
    $request('/transactions/1', 200, 'PUT', [...array_diff_key($historicalInput, ['labels' => true]), 'label' => 'Historical label']);
    $request('/transactions/1', 200, 'PUT', [...$historicalInput, 'labels' => ['Historical label']]);
    $db->exec("INSERT INTO transaction_labels (transaction_id, label, position) VALUES (1, ' Exact ', 1)");
    $request('/transactions/1', 422, 'PUT', [...$historicalInput, 'labels' => ['Historical label', 'new label']]);
    $request('/transactions/2', 422, 'PUT', [...$historicalInput, 'labels' => ['Historical label']]);
    $labels = $request('/tenants/1/labels')['labels'];
    $equal('Owner gets labels from all tenant properties exactly', [in_array(' Exact ', $labels, true), in_array('Exact', $labels, true), in_array('Private label', $labels, true)], [true, true, false]);
    $equal('Editor can list tenant labels', $request('/tenants/1/labels', session: 'finance-editor')['labels'], $labels);
    $request('/tenants/1/labels', 403, session: 'finance-viewer');
    $request('/tenants/1/labels', 403, 'DELETE', ['label' => ' Exact '], 'finance-viewer');
    $request('/tenants/2/labels', 403, session: 'finance-editor');
    $request('/tenants/2/labels', 403, 'DELETE', ['label' => ' Exact '], 'finance-editor');
    $db->exec("UPDATE users SET role = 'admin' WHERE id IN (1, 4)");
    $equal('Admin with owner membership retains access', $request('/tenants/1/labels')['labels'], $labels);
    $request('/tenants/2/labels', 403);
    $request('/tenants/2/labels', 403, 'DELETE', ['label' => ' Exact ']);
    $request('/tenants/1/labels', 403, session: 'finance-viewer');
    $request('/tenants/1/labels', 403, 'DELETE', ['label' => ' Exact '], 'finance-viewer');
    $db->exec("UPDATE users SET role = 'user' WHERE id IN (1, 4)");
    foreach ([[], ['label' => null], ['label' => ''], ['label' => 123]] as $invalid) {
        $request('/tenants/1/labels', 422, 'DELETE', $invalid);
    }
    $snapshot = $db->query('SELECT id, property_id, kind, category, amount, transaction_date, description FROM transactions ORDER BY id')->fetchAll();
    $db->exec("CREATE TRIGGER reject_tenant_label_delete BEFORE UPDATE OF label ON transactions WHEN OLD.id = 2 BEGIN SELECT RAISE(ABORT, 'Fixture failure'); END");
    $request('/tenants/1/labels', 500, 'DELETE', ['label' => ' Exact ']);
    $equal('Failed tenant deletion rolls back all normalized labels', (int)$db->query("SELECT COUNT(*) FROM transaction_labels WHERE label = ' Exact '")->fetchColumn(), 4);
    $equal('Failed tenant deletion rolls back compatibility fields', $db->query('SELECT label FROM transactions WHERE id = 2')->fetchColumn(), ' Exact ');
    $db->exec('DROP TRIGGER reject_tenant_label_delete');
    $equal('Editor deletes an exact historical label', $request('/tenants/1/labels', 200, 'DELETE', ['label' => ' Exact '], 'finance-editor'), ['ok' => true]);
    $equal('Delete updates first label, preserves secondary deletion and clears last label', $db->query('SELECT id, label FROM transactions WHERE id IN (1, 2, 3) ORDER BY id')->fetchAll(), [['id' => 1, 'label' => 'Historical label'], ['id' => 2, 'label' => ''], ['id' => 3, 'label' => 'Exact']]);
    $equal('Exact deletion preserves other labels and tenants', (int)$db->query("SELECT COUNT(*) FROM transaction_labels WHERE (transaction_id = 3 AND label = 'Exact') OR (transaction_id = 5 AND label = ' Exact ')")->fetchColumn(), 2);
    $db->exec("DELETE FROM transaction_labels WHERE transaction_id = 5 AND label = ' Exact '");
    $equal('Tenant label deletion preserves finance rows', $db->query('SELECT id, property_id, kind, category, amount, transaction_date, description FROM transactions ORDER BY id')->fetchAll(), $snapshot);
    $equal('Missing label deletion is idempotent', $request('/tenants/1/labels', 200, 'DELETE', ['label' => 'missing']), ['ok' => true]);
    $request('/tenants/1/labels', 200, 'DELETE', ['label' => 'Historical label']);
    $request('/tenants/1/labels', 200, 'DELETE', ['label' => 'Exact']);
    $equal('Last remaining legacy label becomes empty', $db->query('SELECT label FROM transactions WHERE id = 1')->fetchColumn(), '');

    $multiId = $request('/transactions', 201, 'POST', $multiInput, 'finance-editor')['id'];
    $multiRow = $request("/transactions?transaction_id=$multiId")['transactions'][0];
    $equal('Multiple labels are deduplicated and authoritative', [$multiRow['labels'], $multiRow['label']], [['Renovierung', 'Förderung'], 'Renovierung']);
    $equal('An unlabeled transaction returns an empty array', $request('/transactions?transaction_id=1')['transactions'][0]['labels'], []);
    $equal('Filtering matches a secondary label only once', array_column($request('/transactions?property_id=2&label=' . rawurlencode('Förderung'))['transactions'], 'id'), [$multiId]);
    $equal('Labels from other properties remain available despite date and label filters', $request('/transactions?tenant_id=1&property_id=1&year=2000&month=1&label=Absent')['available_labels'], ['Förderung', 'Modernisierung', 'Renovierung']);
    $equal('Label totals stay scoped to the selected property', in_array('Förderung', array_column($request('/transactions?property_id=1')['label_totals'], 'label'), true), false);
    $multiTotals = array_values(array_filter($request('/transactions?property_id=2')['label_totals'], static fn(array $row): bool => in_array($row['label'], ['Förderung', 'Renovierung'], true)));
    $equal('Each label subtracts the full expense amount separately', array_map(static fn(array $row): array => [$row['label'], (float)$row['total']], $multiTotals), [['Förderung', -10.0], ['Renovierung', -10.0]]);
    $secondMultiId = $request('/transactions', 201, 'POST', [...$multiInput, 'kind' => 'income', 'amount' => 6, 'labels' => ['Förderung', 'Renovierung']], 'finance-editor')['id'];
    $sharedTotals = array_values(array_filter($request('/transactions?property_id=2')['label_totals'], static fn(array $row): bool => in_array($row['label'], ['Förderung', 'Renovierung'], true)));
    $equal('Shared labels subtract expenses independently of label order', array_map(static fn(array $row): array => [$row['label'], (float)$row['total']], $sharedTotals), [['Förderung', -4.0], ['Renovierung', -4.0]]);
    $equal('Both transaction kinds are subtotaled separately for the label', array_map(static fn(array $row): array => [(float)$row['income'], (float)$row['expense']], $sharedTotals), [[6.0, 10.0], [6.0, 10.0]]);
    $request("/transactions/$secondMultiId", 200, 'DELETE', session: 'finance-editor');
    $csvRow = array_values(array_filter($request('/export.csv?tenant_id=1', csv: true), static fn(array $row): bool => ($row[3] ?? '') === 'Multiple labels'))[0];
    $equal('CSV export includes all labels in a single escaped cell', [count($csvRow), $csvRow[4]], [7, 'Renovierung, Förderung']);
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => ['=SUM(1;2)', 'Quoted"label";extra']], 'finance-editor');
    $csvRow = array_values(array_filter($request('/export.csv?tenant_id=1', csv: true), static fn(array $row): bool => ($row[3] ?? '') === 'Multiple labels'))[0];
    $equal('CSV labels retain quotes and separators and neutralize formulas', [count($csvRow), $csvRow[4]], [7, '\'=SUM(1;2), Quoted"label";extra']);
    $request("/transactions/$multiId", 200, 'PUT', [...array_diff_key($multiInput, ['labels' => true]), 'label' => 'LegacyReplacement'], 'finance-editor');
    $equal('A legacy label replacement updates the normalized array', $request("/transactions?transaction_id=$multiId")['transactions'][0]['labels'], ['LegacyReplacement']);
    $request("/transactions/$multiId", 200, 'PUT', $multiInput, 'finance-editor');
    $request("/transactions/$multiId", 200, 'PUT', ['property_id' => 1, ...array_diff_key($multiInput, ['property_id' => true, 'labels' => true, 'label' => true])], 'finance-editor');
    $equal('Omitted labels survive property moves', $request("/transactions?transaction_id=$multiId")['transactions'][0]['labels'], ['Renovierung', 'Förderung']);
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => ['Förderung']], 'finance-editor');
    $equal('Removing the first label updates the compatibility label', $request("/transactions?transaction_id=$multiId")['transactions'][0]['label'], 'Förderung');
    $equal('Removed labels disappear from suggestions', in_array('Renovierung', $request('/transactions')['available_labels'], true), false);
    $equal('Removed labels no longer match filters', $request('/transactions?label=Renovierung')['transactions'], []);
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => []], 'finance-editor');
    $equal('An empty labels array clears the legacy field', $request("/transactions?transaction_id=$multiId")['transactions'][0]['label'], '');
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => ['Förderung']], 'finance-editor');
    $request("/transactions/$multiId", 200, 'PUT', [...array_diff_key($multiInput, ['labels' => true]), 'label' => ''], 'finance-editor');
    $equal('An empty legacy label clears all normalized labels', $request("/transactions?transaction_id=$multiId")['transactions'][0]['labels'], []);
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => ['Förderung']], 'finance-editor');
    foreach ([null, 'Not an array', ['nested' => 'Invalid'], [123], [null], [[]], [str_repeat('ä', 101)], array_fill(0, 21, 'Label')] as $invalidLabels) {
        $request('/transactions', 422, 'POST', [...$multiInput, 'labels' => $invalidLabels]);
        $request("/transactions/$multiId", 422, 'PUT', [...$multiInput, 'labels' => $invalidLabels]);
    }
    $equal('Invalid updates preserve existing labels', $request("/transactions?transaction_id=$multiId")['transactions'][0]['labels'], ['Förderung']);
    $boundaryLabels = [str_repeat('ä', 100), ...array_map(static fn(int $i): string => "Label$i", range(1, 19))];
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => $boundaryLabels], 'finance-editor');
    $equal('Twenty labels and one-hundred-character Unicode labels are accepted', $request("/transactions?transaction_id=$multiId")['transactions'][0]['labels'], $boundaryLabels);
    $request("/transactions/$multiId", 200, 'PUT', [...$multiInput, 'labels' => ['Förderung']], 'finance-editor');
    $request("/transactions/$multiId", 403, 'PUT', [...$multiInput, 'labels' => ['Unauthorized']], 'finance-viewer');
    $request("/transactions/$multiId", 403, 'PUT', [...$multiInput, 'property_id' => 3, 'labels' => ['Unauthorized']], 'finance-editor');
    $request('/transactions/5', 403, 'PUT', $multiInput, 'finance-editor');
    $request('/transactions?property_id=3&label=Private', 403, session: 'finance-editor');
    $request('/transactions', 403, 'POST', $multiInput, 'finance-viewer');
    $request('/transactions', 403, 'POST', [...$multiInput, 'property_id' => 3], 'finance-editor');
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (2, 1, 'viewer')");
    $equal('Suggestions are scoped to the requested tenant even with access to another', $request('/transactions?tenant_id=2')['available_labels'], ['Private label']);
    $equal('A different accessible tenant does not leak into selected tenant suggestions', in_array('Private label', $request('/transactions?tenant_id=1')['available_labels'], true), false);
    $db->exec("DELETE FROM tenant_memberships WHERE tenant_id = 2 AND user_id = 1");

    $db->exec("UPDATE transactions SET label = CASE id WHEN 1 THEN 'Retained' WHEN 2 THEN 'Rename source' WHEN 3 THEN 'Rename source' END WHERE id IN (1, 2, 3)");
    $db->exec("INSERT INTO transaction_labels (transaction_id, label, position) VALUES (1, 'Retained', 0), (1, 'Rename source', 1), (2, 'Rename source', 0), (3, 'Rename source', 0), (3, 'Target', 1), (5, 'Rename source', 1)");
    $request('/tenants/1/labels', 422, 'PUT', ['label' => 'Rename source', 'new_label' => 'new label']);
    $request('/tenants/1/labels', 422, 'PUT', ['label' => 'Rename source', 'new_label' => str_repeat('x', 101)]);
    $request('/tenants/1/labels', 403, 'PUT', ['label' => 'Rename source', 'new_label' => 'Target'], 'finance-viewer');
    $renameRowsBefore = $db->query('SELECT id, property_id, kind, category, amount, transaction_date, description FROM transactions ORDER BY id')->fetchAll();
    $renameLegacyBefore = $db->query('SELECT id, label FROM transactions ORDER BY id')->fetchAll();
    $renameLabelsBefore = $db->query("SELECT transaction_id, label, position FROM transaction_labels WHERE transaction_id IN (1, 2, 3, 5) ORDER BY transaction_id, position, label")->fetchAll();
    $db->exec("CREATE TRIGGER reject_tenant_label_rename BEFORE UPDATE OF label ON transactions WHEN OLD.id = 2 BEGIN SELECT RAISE(ABORT, 'Fixture failure'); END");
    $request('/tenants/1/labels', 500, 'PUT', ['label' => 'Rename source', 'new_label' => 'Target']);
    $equal('Failed tenant rename rolls back normalized labels', $db->query("SELECT transaction_id, label, position FROM transaction_labels WHERE transaction_id IN (1, 2, 3, 5) ORDER BY transaction_id, position, label")->fetchAll(), $renameLabelsBefore);
    $equal('Failed tenant rename rolls back compatibility fields and retains transaction rows', [
        $db->query('SELECT id, label FROM transactions ORDER BY id')->fetchAll(),
        $db->query('SELECT id, property_id, kind, category, amount, transaction_date, description FROM transactions ORDER BY id')->fetchAll(),
    ], [$renameLegacyBefore, $renameRowsBefore]);
    $db->exec('DROP TRIGGER reject_tenant_label_rename');
    $renameResponse = $request('/tenants/1/labels', 200, 'PUT', ['label' => 'Rename source', 'new_label' => 'Target'], 'finance-editor');
    $equal('Editor renames a tenant label across properties', $renameResponse['ok'], true);
    $equal('Rename response returns current tenant labels', [in_array('Rename source', $renameResponse['labels'], true), in_array('Target', $renameResponse['labels'], true)], [false, true]);
    $equal('Rename preserves row data and transaction records', $db->query('SELECT id, property_id, kind, category, amount, transaction_date, description FROM transactions ORDER BY id')->fetchAll(), $renameRowsBefore);
    $equal('Rename collapses a destination collision without changing label order', $db->query('SELECT transaction_id, label, position FROM transaction_labels WHERE transaction_id IN (1, 2, 3) ORDER BY transaction_id, position, label')->fetchAll(), [
        ['transaction_id' => 1, 'label' => 'Retained', 'position' => 0],
        ['transaction_id' => 1, 'label' => 'Target', 'position' => 1],
        ['transaction_id' => 2, 'label' => 'Target', 'position' => 0],
        ['transaction_id' => 3, 'label' => 'Target', 'position' => 1],
    ]);
    $equal('Rename updates legacy labels to the first remaining label', $db->query('SELECT id, label FROM transactions WHERE id IN (1, 2, 3) ORDER BY id')->fetchAll(), [
        ['id' => 1, 'label' => 'Retained'], ['id' => 2, 'label' => 'Target'], ['id' => 3, 'label' => 'Target'],
    ]);
    $equal('Rename leaves the other tenant unchanged', $db->query('SELECT label, position FROM transaction_labels WHERE transaction_id = 5 ORDER BY position, label')->fetchAll(), [
        ['label' => 'Private label', 'position' => 0], ['label' => 'Rename source', 'position' => 1],
    ]);
    $equal('Renamed labels are scoped to this tenant', [in_array('Rename source', $request('/tenants/1/labels')['labels'], true), in_array('Target', $request('/tenants/1/labels')['labels'], true)], [false, true]);

    $auditCount = (int)$db->query('SELECT COUNT(*) FROM audit_events')->fetchColumn();
    $transactionCount = (int)$db->query('SELECT COUNT(*) FROM transactions')->fetchColumn();
    $db->exec("CREATE TRIGGER reject_label BEFORE INSERT ON transaction_labels WHEN NEW.label = 'Rejected' BEGIN SELECT RAISE(ABORT, 'Fixture label failure'); END");
    $request('/transactions', 500, 'POST', [...$multiInput, 'labels' => ['Rejected']]);
    $equal('A label insertion failure rolls back transaction creation', (int)$db->query('SELECT COUNT(*) FROM transactions')->fetchColumn(), $transactionCount);
    $request("/transactions/$multiId", 500, 'PUT', [...$multiInput, 'amount' => 99, 'labels' => ['NewLabel', 'Rejected']]);
    $rolledBackRow = $request("/transactions?transaction_id=$multiId")['transactions'][0];
    $equal('A label insertion failure rolls back all transaction changes', [$rolledBackRow['labels'], $rolledBackRow['label'], (float)$rolledBackRow['amount']], [['Förderung'], 'Förderung', 10.0]);
    $equal('Failed writes leave no audit events', (int)$db->query('SELECT COUNT(*) FROM audit_events')->fetchColumn(), $auditCount);
    $db->exec('DROP TRIGGER reject_label');
    $request("/transactions/$multiId", 200, 'DELETE', session: 'finance-editor');
    $equal('Deletion cascades all normalized labels', (int)$db->query("SELECT COUNT(*) FROM transaction_labels WHERE transaction_id = $multiId")->fetchColumn(), 0);
    $equal('Deletion removes obsolete label totals', in_array('Förderung', array_column($request('/transactions')['label_totals'], 'label'), true), false);
    $equal('Successful multiple-label deletion retains its audit event', (int)$db->query("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'transaction' AND entity_id = $multiId AND action = 'deleted'")->fetchColumn(), 1);

    // Issue #202: transaktionaler Bulk-Endpunkt für Inline-Kategorie und
    // Mehrfachauswahl. Eigene Einträge in der Vergangenheit, damit die
    // Monats-Kennzahlen unten unverändert bleiben; danach wieder löschen.
    $bulkDate = '2020-01-01';
    $bulkFirstId = $request('/transactions', 201, 'POST', ['property_id' => 1, 'kind' => 'expense', 'category' => 'Repair', 'amount' => 11, 'transaction_date' => $bulkDate, 'labels' => ['Bestand']])['id'];
    $bulkSecondId = $request('/transactions', 201, 'POST', ['property_id' => 2, 'kind' => 'expense', 'category' => 'Repair', 'amount' => 22, 'transaction_date' => $bulkDate, 'labels' => []])['id'];
    $bulkAuditBefore = (int)$db->query("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'transaction' AND action = 'updated' AND entity_id IN ($bulkFirstId, $bulkSecondId)")->fetchColumn();
    $equal('Bulk update changes category and merges labels', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkFirstId, $bulkSecondId], 'category' => 'Strom', 'add_labels' => ['bestand', 'Neu']]), ['ok' => true, 'updated' => 2]);
    $bulkFirst = $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0];
    $bulkSecond = $request("/transactions?transaction_id=$bulkSecondId")['transactions'][0];
    $equal('Bulk update keeps existing labels and canonicalizes new ones', [[$bulkFirst['category'], $bulkFirst['labels'], $bulkFirst['label']], [$bulkSecond['category'], $bulkSecond['labels'], $bulkSecond['label']]], [['Strom', ['Bestand', 'Neu'], 'Bestand'], ['Strom', ['Bestand', 'Neu'], 'Bestand']]);
    $equal('Bulk update records an audit event per transaction', (int)$db->query("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'transaction' AND action = 'updated' AND entity_id IN ($bulkFirstId, $bulkSecondId)")->fetchColumn(), $bulkAuditBefore + 2);
    $equal('Inline category update uses the bulk endpoint with one id', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkFirstId], 'category' => 'Wasser']), ['ok' => true, 'updated' => 1]);
    $equal('Inline category update leaves other fields untouched', [$request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['category'], $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['labels'], (float)$request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['amount']], ['Wasser', ['Bestand', 'Neu'], 11.0]);
    $request('/transactions/bulk?tenant_id=1', 404, 'PATCH', ['ids' => [$bulkFirstId, 999999], 'category' => 'Internet']);
    $equal('Bulk update with a missing id rolls back completely', $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['category'], 'Wasser');
    foreach ([['ids' => [], 'category' => 'Strom'], ['ids' => [$bulkFirstId, $bulkFirstId], 'category' => 'Strom'], ['ids' => range(1, 101), 'category' => 'Strom'], ['ids' => [0], 'category' => 'Strom'], ['ids' => [$bulkFirstId]], ['ids' => [$bulkFirstId], 'category' => ''], ['ids' => [$bulkFirstId], 'category' => str_repeat('x', 81)], ['ids' => [$bulkFirstId], 'add_labels' => []], ['ids' => [$bulkFirstId], 'add_labels' => ['neues label']]] as $invalidBulk) {
        $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', $invalidBulk);
    }
    $equal('Invalid bulk updates change nothing', $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['category'], 'Wasser');
    $request('/transactions/bulk?tenant_id=1', 403, 'PATCH', ['ids' => [$bulkFirstId], 'category' => 'Internet'], 'finance-viewer');
    $request('/transactions/bulk', 403, 'PATCH', ['ids' => [$bulkFirstId, 5], 'category' => 'Internet'], 'finance-editor');
    $equal('Bulk update without edit permission rolls back completely', $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['category'], 'Wasser');
    $bulkFullId = $request('/transactions', 201, 'POST', ['property_id' => 1, 'kind' => 'expense', 'category' => 'Repair', 'amount' => 33, 'transaction_date' => $bulkDate, 'labels' => array_map(static fn(int $i): string => "Bulk$i", range(1, 20))])['id'];
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkFirstId, $bulkFullId], 'add_labels' => ['Extra']]);
    $equal('Bulk label limit rolls back the whole selection', [$request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['labels'], count($request("/transactions?transaction_id=$bulkFullId")['transactions'][0]['labels'])], [['Bestand', 'Neu'], 20]);
    // Review-Funde #202: Label-only-Pfad, Typ-Validierung, bestehendes
    // Leerzeichen-Label, Gegenart-Kategorie, No-Op ohne Audit-Event.
    $equal('Bulk label-only update keeps the category', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkSecondId], 'add_labels' => ['NurLabel']]), ['ok' => true, 'updated' => 1]);
    $equal('Bulk label-only update appends the label', [$request("/transactions?transaction_id=$bulkSecondId")['transactions'][0]['category'], $request("/transactions?transaction_id=$bulkSecondId")['transactions'][0]['labels']], ['Strom', ['Bestand', 'Neu', 'NurLabel']]);
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkFirstId], 'add_labels' => 'Neu']);
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkFirstId], 'category' => 123]);
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkFirstId], 'category' => ['Strom']]);
    $db->prepare('INSERT INTO transaction_labels (transaction_id, label, position) VALUES (?, ?, ?)')->execute([$bulkSecondId, 'Altes Label', 3]);
    $equal('Bulk update can add an existing label with a space', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkFirstId], 'add_labels' => ['Altes Label']]), ['ok' => true, 'updated' => 1]);
    $equal('Existing space label was added verbatim', $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['labels'], ['Bestand', 'Neu', 'Altes Label']);
    $bulkIncomeId = $request('/transactions', 201, 'POST', ['property_id' => 1, 'kind' => 'income', 'category' => 'Mieteinnahmen', 'amount' => 44, 'transaction_date' => $bulkDate, 'labels' => []])['id'];
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkFirstId], 'category' => 'Mieteinnahmen']);
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkIncomeId], 'category' => 'Strom']);
    $equal('Known category of the other kind changes nothing', [$request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['category'], $request("/transactions?transaction_id=$bulkIncomeId")['transactions'][0]['category']], ['Wasser', 'Mieteinnahmen']);
    $request('/transactions/bulk?tenant_id=1', 422, 'PATCH', ['ids' => [$bulkIncomeId], 'category' => 'Reinigung']);
    $equal('Reinigung is allowed for expense', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkSecondId], 'category' => 'Reinigung']), ['ok' => true, 'updated' => 1]);
    $equal('Custom category stays allowed', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkIncomeId], 'category' => 'Eigene Kategorie']), ['ok' => true, 'updated' => 1]);
    $bulkNoOpAuditBefore = (int)$db->query("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'transaction' AND action = 'updated' AND entity_id = $bulkFirstId")->fetchColumn();
    $equal('No-op bulk update reports zero updated', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkFirstId], 'category' => 'Wasser', 'add_labels' => ['Bestand']]), ['ok' => true, 'updated' => 0]);
    $equal('No-op bulk update records no audit event', (int)$db->query("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'transaction' AND action = 'updated' AND entity_id = $bulkFirstId")->fetchColumn(), $bulkNoOpAuditBefore);
    $equal('Mixed no-op and change counts only the change', $request('/transactions/bulk?tenant_id=1', 200, 'PATCH', ['ids' => [$bulkFirstId, $bulkSecondId], 'category' => 'Wasser']), ['ok' => true, 'updated' => 1]);
    // Copilot-Review #221: Auswahl über zwei Mandanten ablehnen, damit die
    // mandantenlokale Leerzeichen-Label-Ausnahme nicht vermischt wird.
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (2, 1, 'user')");
    $bulkForeignId = $request('/transactions?tenant_id=2', 201, 'POST', ['property_id' => 3, 'kind' => 'expense', 'category' => 'Repair', 'amount' => 55, 'transaction_date' => $bulkDate, 'labels' => []])['id'];
    $request('/transactions/bulk', 422, 'PATCH', ['ids' => [$bulkFirstId, $bulkForeignId], 'add_labels' => ['Altes Label']]);
    $equal('Cross-tenant bulk selection changes nothing', $request("/transactions?transaction_id=$bulkForeignId&tenant_id=2")['transactions'][0]['labels'], []);
    $request("/transactions/$bulkForeignId?tenant_id=2", 200, 'DELETE');
    $db->exec('DELETE FROM tenant_memberships WHERE tenant_id = 2 AND user_id = 1');
    // Copilot-Review #221: Veraltetes Edit-Formular (PUT) darf ein
    // Inline-/Bulk-Update nicht still überschreiben.
    $stalePut = ['property_id' => 1, 'kind' => 'expense', 'category' => 'Internet', 'amount' => 11, 'transaction_date' => $bulkDate, 'description' => '', 'labels' => ['Bestand', 'Neu', 'Altes Label'], 'expected_category' => 'Strom', 'expected_labels' => ['Bestand', 'Neu', 'Altes Label']];
    $request("/transactions/$bulkFirstId?tenant_id=1", 409, 'PUT', $stalePut);
    $equal('Stale modal edit does not overwrite the bulk category', $request("/transactions?transaction_id=$bulkFirstId")['transactions'][0]['category'], 'Wasser');
    $equal('Modal edit with current expected values succeeds', $request("/transactions/$bulkFirstId?tenant_id=1", 200, 'PUT', [...$stalePut, 'expected_category' => 'Wasser']), ['ok' => true]);
    foreach ([$bulkFirstId, $bulkSecondId, $bulkFullId, $bulkIncomeId] as $bulkCleanupId) {
        $request("/transactions/$bulkCleanupId", 200, 'DELETE');
    }
    $request('/transactions', 422, 'POST', ['property_id' => 1, 'kind' => 'expense', 'category' => 'Too long', 'amount' => 1, 'transaction_date' => $date, 'label' => str_repeat('x', 101)]);
    $request("/transactions/$transactionId", 422, 'PUT', [...$updatedTransaction, 'amount' => 0]);
    $request("/transactions/$transactionId", 403, 'PUT', $updatedTransaction, 'finance-viewer');
    $request('/transactions/999999', 404, 'PUT', $updatedTransaction);
    $request('/transactions/5', 403, 'DELETE');
    $request("/transactions/$transactionId", 403, 'DELETE', session: 'finance-viewer');
    $equal('Transaction can be deleted by a tenant editor', $request("/transactions/$transactionId", 200, 'DELETE', session: 'finance-editor'), ['ok' => true]);
    $request("/transactions/$transactionId", 404, 'DELETE');
    $equal('Deleting a transaction removes it from finance listings', count(array_filter($request('/transactions?property_id=1')['transactions'], static fn(array $transaction): bool => (int)$transaction['id'] === $transactionId)), 0);
    $dashboard = $request('/dashboard?property_id=1');
    $equal('Monthly income', $dashboard['totals']['income_month'], 1300);
    $equal('Monthly expenses include loan and recurring', $dashboard['totals']['expense_month'], 1500);
    $equal('Total profit includes loan and recurring', $dashboard['totals']['profit'], -200);
    $expenses = array_filter($dashboard['monthly'], static fn(array $row): bool => $row['kind'] === 'expense');
    $equal('Dashboard export includes fixed expenses', array_sum(array_column($expenses, 'total')), 1500);
    $all = $request('/dashboard');
    $equal('All accessible properties income', $all['totals']['income_month'], 1600);
    $equal('All accessible properties expenses', $all['totals']['expense_month'], 1600);
    $equal('All accessible properties profit', $all['totals']['profit'], 0);
    foreach (['day', 'week', 'month', 'quarter', 'year'] as $group) {
        $chart = $request("/analytics?property_id=1&from=$date&to=" . date('Y-m-d') . "&group=$group");
        $equal("$group chart income", array_sum(array_column($chart['points'], 'income')), 1300);
        $equal("$group chart expenses", array_sum(array_column($chart['points'], 'expense')), 1500);
    }
    $allChart = $request("/analytics?from=$date&to=" . date('Y-m-d'));
    $equal('Chart respects access and all properties', array_sum(array_column($allChart['points'], 'expense')), 1600);
    $equal('Second property excludes first loan', $request('/dashboard?property_id=2')['totals']['expense_month'], 100);
    $customExpense = ['property_id' => 2, 'category' => 'Custom interval', 'amount' => 33.33, 'interval_months' => 4, 'start_date' => '2026-01-15'];
    $customExpenseId = $request('/recurring-expenses', 201, 'POST', $customExpense)['id'];
    $utilityExpense = ['property_id' => 2, 'category' => 'Strom & Gas', 'amount' => 45, 'interval_months' => 1, 'start_date' => '2026-01-15'];
    $utilityExpenseId = $request('/recurring-expenses', 201, 'POST', $utilityExpense)['id'];
    $gasExpense = [...$utilityExpense, 'category' => 'Gas'];
    $gasExpenseId = $request('/recurring-expenses', 201, 'POST', $gasExpense)['id'];
    $customCategoryExpense = [...$utilityExpense, 'category' => 'Wartung Wärmepumpe'];
    $customCategoryExpenseId = $request('/recurring-expenses', 201, 'POST', $customCategoryExpense)['id'];
    $expenseCategories = array_column($request('/recurring-expenses?property_id=2')['recurring_expenses'], 'category', 'id');
    $equal('Combined utility category is stored', $expenseCategories[$utilityExpenseId], 'Strom & Gas');
    $equal('Gas category is stored', $expenseCategories[$gasExpenseId], 'Gas');
    $equal('Custom recurring category is stored', $expenseCategories[$customCategoryExpenseId], 'Wartung Wärmepumpe');
    $request('/recurring-expenses', 422, 'POST', [...$customExpense, 'interval_months' => 0]);
    $request('/recurring-expenses', 422, 'POST', [...$customExpense, 'interval_months' => 65536]);
    $equal('Custom recurring interval is returned', (int)array_values(array_filter($request('/recurring-expenses?property_id=2')['recurring_expenses'], static fn(array $expense): bool => (int)$expense['id'] === $customExpenseId))[0]['interval_months'], 4);
    $weeklyExpense = ['property_id' => 2, 'category' => 'Weekly expense', 'amount' => 21.25, 'interval_type' => 'weekly', 'weekday' => 1, 'start_date' => '2026-01-15', 'end_date' => '2026-01-30'];
    $weeklyExpenseId = $request('/recurring-expenses', 201, 'POST', $weeklyExpense)['id'];
    $request('/recurring-expenses', 422, 'POST', [...$weeklyExpense, 'weekday' => 0]);
    $request('/recurring-expenses', 422, 'POST', [...$weeklyExpense, 'weekday' => 8]);
    $weeklyFromApi = array_values(array_filter($request('/recurring-expenses?property_id=2')['recurring_expenses'], static fn(array $expense): bool => (int)$expense['id'] === $weeklyExpenseId))[0];
    $equal('Weekly recurring settings are returned', [$weeklyFromApi['interval_type'], (int)$weeklyFromApi['weekday']], ['weekly', 1]);

    $equal('January 31 installment is clamped in February', scheduled_month_date('2026-01-31', 1)->format('Y-m-d'), '2026-02-28');
    $equal('Clamping does not drift in March', scheduled_month_date('2026-01-31', 2)->format('Y-m-d'), '2026-03-31');
    $equal('Weekly payment starts on selected weekday on or after start date', scheduled_weekday_date('2026-01-15', 1)->format('Y-m-d'), '2026-01-19');
    $db->exec("INSERT INTO recurring_expenses (user_id, property_id, category, amount, interval_months, start_date, end_date) VALUES (1, 2, 'Quarterly', 70, 3, '2026-01-31', '2026-07-30')");
    $rows = fixed_expense_rows($db, '2', '2026-01-01', '2026-12-31');
    $weeklyRows = array_values(array_filter($rows, static fn(array $row): bool => $row['total'] === 21.25));
    $equal('Weekly payments use selected weekday and end date', array_column($weeklyRows, 'transaction_date'), ['2026-01-19', '2026-01-26']);
    $partialWeeklyRows = array_values(array_filter(fixed_expense_rows($db, '2', '2026-01-21', '2026-01-30'), static fn(array $row): bool => $row['total'] === 21.25));
    $equal('Weekly range begins at next selected weekday', array_column($partialWeeklyRows, 'transaction_date'), ['2026-01-26']);
    $quarterlyRows = array_values(array_filter($rows, static fn(array $row): bool => $row['total'] === 70.0));
    $equal('Quarterly intervals and exact end date', array_column($quarterlyRows, 'transaction_date'), ['2026-01-31', '2026-04-30']);
    $customRows = array_values(array_filter($rows, static fn(array $row): bool => $row['total'] === 33.33));
    $equal('Custom interval schedules every four months', array_column($customRows, 'transaction_date'), ['2026-01-15', '2026-05-15', '2026-09-15']);
    $weeklyUpdate = [...$weeklyExpense, 'category' => 'Updated weekly expense', 'amount' => 25.50, 'description' => 'Updated schedule', 'weekday' => 5, 'start_date' => '2026-02-01', 'end_date' => null];
    $equal('Recurring expense can be edited', $request("/recurring-expenses/$weeklyExpenseId", 200, 'PUT', $weeklyUpdate), ['ok' => true]);
    $weeklyUpdated = array_values(array_filter($request('/recurring-expenses?property_id=2')['recurring_expenses'], static fn(array $expense): bool => (int)$expense['id'] === $weeklyExpenseId))[0];
    $equal('Recurring edit updates payment and weekly schedule', [$weeklyUpdated['category'], (float)$weeklyUpdated['amount'], $weeklyUpdated['description'], (int)$weeklyUpdated['weekday'], $weeklyUpdated['start_date'], $weeklyUpdated['end_date']], ['Updated weekly expense', 25.5, 'Updated schedule', 5, '2026-02-01', null]);
    $request("/recurring-expenses/$weeklyExpenseId", 422, 'PUT', [...$weeklyUpdate, 'weekday' => 8]);
    $request("/recurring-expenses/$weeklyExpenseId", 403, 'PUT', $weeklyUpdate, 'finance-viewer');
    $request('/recurring-expenses/999999', 404, 'PUT', $weeklyUpdate);
    $partialRecurring = array_values(array_filter(fixed_expense_rows($db, '2', '2026-02-01', '2026-04-29'), static fn(array $row): bool => $row['total'] === 70.0));
    $equal('Partial range excludes costs before start', $partialRecurring, []);
    $db->exec("INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (1, 1, '$month-15', 500)");
    $equal('Special payment uses its own date', array_sum(array_column(fixed_expense_rows($db, '1', "$month-15", "$month-15"), 'total')), 500);
    $equal('Month includes special payment once', fixed_costs_by_month($db, '1', $month, $month)[$month]['loans'], 1900);

    $db->exec("INSERT INTO properties (id, user_id, tenant_id, name, purchase_price, building_price, inventory_price, building_share, depreciation_rate, purchase_date) VALUES (4, 1, 1, 'Tax cottage', 100000.63, 79000.01, 12500, 80, 2.3, '2026-04-15'), (5, 1, 1, 'Fully depreciated', 100, NULL, 0, 100, 100, '2000-01-01')");
    $db->exec("INSERT INTO bookings (user_id, property_id, booking_number, platform, arrival, departure, amount, fees, payout) VALUES
        (1, 4, 'TAX-BOOK', 'Airbnb', '2026-01-30', '2026-02-02', 400, 40, 360),
        (1, 4, 'CROSS-YEAR', 'Direkt', '2025-12-30', '2026-01-02', 200, 0, 200)");
    $db->exec("INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date, description) VALUES
        (1, 4, 'income', 'Rent', 1000.11, '2026-01-01', 'First annual item'),
        (1, 4, 'expense', 'Strom', 30.01, '2026-01-02', ''),
        (1, 4, 'expense', 'Zinsen', 70.02, '2026-01-03', ''),
        (1, 4, 'expense', 'Tilgung', 200.03, '2026-01-04', ''),
        (1, 4, 'expense', 'Kreditrate', 300.04, '2026-01-05', ''),
        (1, 4, 'expense', 'Grundsteuer', 40.05, '2026-01-06', ''),
        (1, 4, 'income', 'Rent', 10.09, '2026-12-31', 'Last annual item'),
        (1, 4, 'income', 'Rent', 999.99, '2025-12-31', ''),
        (1, 4, 'income', 'Rent', 888.88, '2027-01-01', '')");
    $db->exec("INSERT INTO property_tax_payments (user_id, property_id, payment_date, amount, description) VALUES
        (1, 4, '2026-01-06', 40.05, 'Duplicate'), (1, 4, '2026-02-15', 60.07, 'Tax payment'),
        (1, 4, '2025-12-31', 50, 'Prior year'), (2, 3, '2026-02-15', 9999, 'Private tax')");
    $db->exec("INSERT INTO loans (id, user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date) VALUES (4, 1, 4, 'Tax bank', 10000, 12, 0, 120, 1000, '2026-01-31')");
    $db->exec("INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (1, 4, '2026-02-15', 123.45)");
    $report = $request('/tax/euer?property_id=4&year=2026');
    $equal('Tax report has all twelve months', count($report['monthly']), 12);
    $equal('Tax report property identity', array_map(static fn(array $property): array => ['id' => $property['id'], 'name' => $property['name']], $report['properties']), [['id' => 4, 'name' => 'Tax cottage']]);
    $equal('Tax report includes exact property building value', $report['properties'][0]['building_price'], 79000.01);
    $equal('Tax report includes inventory separately', $report['properties'][0]['inventory_price'], 12500.0);
    $equal('Tax report includes overlapping rental bookings', array_column($report['bookings'], 'booking_number'), ['CROSS-YEAR', 'TAX-BOOK']);
    $equal('Tax report booking includes platform payout details', [$report['bookings'][1]['platform'], $report['bookings'][1]['payout']], ['Airbnb', 360.0]);
    $equal('Tax income includes full year only', $report['income'], 1010.20);
    $equal('Tax expenses deduplicate property tax', $report['expenses'], 700.22);
    $equal('Tax expenses exclude principal and unsplit installments', $report['deductible_expenses'], 200.15);
    $equal('Tax interest excludes loan forecasts', $report['interest_expenses'], 70.02);
    $equal('Tax report includes all paid items', count($report['entries']), 8);
    $equal('Tax report contains December 31 item', $report['entries'][7]['description'], 'Last annual item');
    $equal('Tax categories combine both tax sources', array_values(array_filter($report['categories'], static fn(array $row): bool => $row['category'] === 'Grundsteuer'))[0]['total'], 100.12);
    $equal('AfA starts in purchase month', array_slice($report['afa'][0]['months'], 0, 3), [0, 0, 0]);
    $equal('AfA uses the exact building value', $report['afa'][0]['annual_afa'], 1817.0);
    $equal('AfA excludes inventory value', $report['afa'][0]['annual_afa'], round(79000.01 * 2.3 / 100, 2));
    $equal('AfA purchase year is prorated', $report['afa_total'], 1362.75);
    $equal('AfA monthly allocation reconciles to cents', round(array_sum($report['afa'][0]['months']), 2), $report['afa_total']);
    $equal('January expense total', $report['monthly'][0]['expenses'], 640.15);
    $equal('February contains paid tax only', $report['monthly'][1]['expenses'], 60.07);
    $equal('Loan interest separated', $report['loan_monthly'][0]['interest'], 100);
    $equal('Loan regular principal separated', $report['loan_monthly'][0]['principal'], 900);
    $equal('Loan extra payment included in plan once', $report['loan_monthly'][1]['extra_payment'], 123.45);
    foreach (['income', 'expenses', 'deductible_expenses', 'cash_result', 'taxable_result_after_afa'] as $key) {
        $equal("Tax monthly $key equals year", round(array_sum(array_column($report['monthly'], $key)), 2), $report[$key]);
    }
    foreach ($report['categories'] as $category) {
        $equal('Category monthly amounts equal annual amount', round(array_sum($category['months']), 2), $category['total']);
    }
    $equal('Tax result deducts AfA once', $report['taxable_result_after_afa'], -552.70);
    $equal('Before purchase no AfA', $request('/tax/euer?property_id=4&year=2025')['afa_total'], 0);
    $fullyDepreciated = $request('/tax/euer?property_id=5&year=2026');
    $equal('Fully depreciated property has zero current AfA', $fullyDepreciated['afa_total'], 0);
    $equal('Tax export derives missing building value from building share', $fullyDepreciated['properties'][0]['building_price'], 100.0);
    $empty = $request('/tax/euer?property_id=4&year=2030');
    $equal('Empty tax year has zero totals', $empty['income'], 0);
    $equal('Empty tax year retains twelve months', count($empty['monthly']), 12);
    $equal('Empty tax year has no paid items', $empty['entries'], []);
    $equal('No loans after payoff', $empty['loan_entries'], []);
    $equal('Tax report rejects inaccessible property', isset($request('/tax/euer?property_id=3&year=2026', 403)['error']), true);
    foreach (['year=abc', 'year=1999', 'year=2101', 'property_id=abc', 'property_id=0', 'property_id=-1'] as $query) {
        $equal('Tax report rejects invalid filter', isset($request('/tax/euer?' . $query, 422)['error']), true);
    }
    $allTax = $request('/tax/euer?year=2026');
    $equal('Tax report excludes private transactions', in_array('Private', array_column($allTax['entries'], 'property_name'), true), false);
    $equal('Tax report excludes private loans', in_array('Private', array_column($allTax['loan_entries'], 'property_name'), true), false);

    $insert = $db->prepare("INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date, description) VALUES (1, 4, 'expense', 'Reinigung', 0.01, '2026-06-01', ?)");
    for ($index = 0; $index < 601; $index++) {
        $insert->execute(["Item $index"]);
    }
    $complete = $request('/tax/euer?property_id=4&year=2026');
    $equal('Tax report does not apply transaction UI limit', count($complete['entries']), 609);
    $equal('Small expense amounts reconcile in cents', $complete['expenses'], 706.23);

    $db->exec("INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date) VALUES
        (1, 4, 'income', 'Mieteinnahmen', 100.11, '2026-01-20'), (1, 4, 'income', 'Reinigungspauschale', 20.22, '2026-01-20'),
        (1, 4, 'income', 'Airbnb', 50.33, '2026-02-20'), (1, 4, 'expense', 'Provisionen', 5.55, '2026-02-20'),
        (1, 4, 'expense', 'Anschaffungen', 400, '2026-02-20'), (1, 4, 'expense', 'Custom category', 10.10, '2026-02-20')");
    $grouped = $request('/tax/euer?property_id=4&year=2026');
    $groups = array_column($grouped['groups'], null, 'group');
    $equal('Rent income dimension', $groups['Mieteinnahmen']['total'], 1110.31);
    $equal('Cleaning income dimension separate from cleaning costs', $groups['Reinigungspauschalen']['total'], 20.22);
    $equal('Legacy platform payout is not guessed as rent', $groups['Unaufgeteilte Buchungseinnahmen']['total'], 50.33);
    $equal('Commission group', $groups['Vertrieb/Provisionen']['total'], 5.55);
    $equal('Acquisitions require tax review', $groups['Instandhaltung/Anschaffungen']['total'], 400);
    $equal('Unknown expense category preserved', $groups['Sonstige Ausgaben']['total'], 10.10);
    $equal('Acquisitions excluded from provisional immediate deduction', $grouped['deductible_expenses'], 221.81);
    foreach (['income', 'expense'] as $kind) {
        $matching = array_filter($grouped['groups'], static fn(array $r): bool => $r['kind'] === $kind);
        $equal('Groups reconcile to paid totals', round(array_sum(array_column($matching, 'total')), 2), $grouped[$kind === 'income' ? 'income' : 'expenses']);
        foreach ($matching as $row) $equal('Group month/year reconciliation', round(array_sum($row['months']), 2), $row['total']);
    }

    $db->exec("INSERT INTO properties (id, user_id, tenant_id, name, address) VALUES (6, 1, 1, 'Occupancy fixture', 'Destination fixture')");
    $db->exec("INSERT INTO bookings (user_id, property_id, booking_number, arrival, departure) VALUES
        (1, 6, 'boundary-before', '2023-12-31', '2024-01-02'),
        (1, 6, 'a', '2024-01-30', '2024-02-03'), (1, 6, 'overlap', '2024-02-01', '2024-02-04'),
        (1, 6, 'leap', '2024-02-28', '2024-03-02'), (1, 6, 'boundary-after', '2024-12-31', '2025-01-02'),
        (2, 3, 'private', '2024-01-01', '2025-01-01')");
    $db->exec("INSERT INTO calendar_blocks (user_id, property_id, start_date, end_date, usage_type, description) VALUES
        (1, 6, '2024-02-04', '2024-02-06', 'own_use', 'Private stay'),
        (1, 6, '2024-02-06', '2024-02-08', 'unavailable', 'Repair'),
        (1, 6, '2024-02-02', '2024-02-03', 'own_use', 'Conflict'),
        (1, 6, '2024-03-30', '2024-04-02', 'own_use', 'DST boundary')");
    $usage = $request('/tax/euer?property_id=6&year=2024')['occupancy'];
    $equal('Leap year calendar total', $usage['annual']['calendar_days'], 366);
    $equal('Unique rental days across overlaps and year boundaries', $usage['annual']['rented_days'], 10);
    $equal('Explicit own use including DST boundary', $usage['annual']['own_use_days'], 5);
    $equal('Unknown blocks do not become own use', $usage['annual']['unavailable_days'], 2);
    $equal('Conflicts and overlapping rentals surfaced not silently added', $usage['annual']['conflict_days'], 2);
    $equal('Vacancy excludes rentals, own use and other blocks', $usage['annual']['vacant_days'], 349);
    $equal('February rental month boundary and leap day', $usage['monthly'][1]['rented_days'], 5);
    $equal('February leap days total', $usage['monthly'][1]['calendar_days'], 29);
    foreach ($usage['annual'] as $field => $value) $equal('Occupancy monthly/year reconciliation', array_sum(array_column($usage['monthly'], $field)), $value);
    $equal('Per-property occupancy matches aggregate', $usage['properties'][0]['annual'], $usage['annual']);
    $calendar = $request('/calendar?property_id=6&year=2024&month=2');
    $equal('Calendar and report use same unique rental days', $calendar['occupied_nights'], 5);
    $equal('Calendar and report occupancy dimensions agree', $calendar['usage_days'], $usage['monthly'][1]);
    $equal('All-property report does not include private rental days', $request('/tax/euer?year=2024')['occupancy']['annual']['rented_days'], 10);
    $allOccupancy = $request('/tax/euer?year=2024')['occupancy'];
    $equal('All-property occupancy calendar days sum all properties', $allOccupancy['annual']['calendar_days'], array_sum(array_column(array_column($allOccupancy['properties'], 'annual'), 'calendar_days')));

    $ownBlock = $request('/calendar/blocks', 201, 'POST', ['property_id' => 6, 'start_date' => '2024-05-01', 'end_date' => '2024-05-03', 'usage_type' => 'own_use']);
    $equal('Own-use entry contributes to report', $request('/tax/euer?property_id=6&year=2024')['occupancy']['annual']['own_use_days'], 7);
    $request('/calendar/blocks/' . $ownBlock['id'], 200, 'PUT', ['usage_type' => 'unavailable']);
    $equal('Reclassifying own use updates report', $request('/tax/euer?property_id=6&year=2024')['occupancy']['annual']['own_use_days'], 5);
    $request('/calendar/blocks/' . $ownBlock['id'], 200, 'DELETE');
    $request('/calendar/blocks', 409, 'POST', ['property_id' => 6, 'start_date' => '2024-02-01', 'end_date' => '2024-02-02', 'usage_type' => 'own_use']);
    $request('/calendar/blocks', 422, 'POST', ['property_id' => 6, 'start_date' => '2024-05-01', 'end_date' => '2024-05-03', 'usage_type' => 'guess']);

    $request('/properties/6/travel-origin', 200, 'PUT', ['origin_address' => 'Origin fixture']);
    $equal('Personal origin saved per property', $request('/properties/6/travel-origin')['origin_address'], 'Origin fixture');
    $request('/properties/3/travel-origin', 403, 'PUT', ['origin_address' => 'Unauthorized']);
    $request('/properties/6/travel-origin', 422, 'PUT', ['origin_address' => '']);
    $tripInput = ['property_id' => 6, 'trip_date' => '2024-02-29', 'purpose' => 'Property maintenance', 'distance_source' => 'manual', 'outbound_km' => 125.25, 'return_km' => 126.5, 'round_trip' => true, 'distance_note' => 'Odometer fixture'];
    $trip = $request('/trips', 201, 'POST', $tripInput);
    $trips = $request('/tax/euer?property_id=6&year=2024')['trips'];
    $equal('Trip month/year count', $trips['annual']['count'], 1);
    $equal('Trip kilometers both directions independently', $trips['annual']['km'], 251.75);
    $equal('Trip date/purpose preserved', $trips['entries'][0]['purpose'], 'Property maintenance');
    $equal('Trip February grouping', $trips['monthly'][1]['km'], 251.75);
    $equal('Trip snapshots do not leak home address in reports', isset($trips['entries'][0]['origin_address']), false);
    $listedTrip = array_values(array_filter($request('/trips?property_id=6&year=2024')['trips'], static fn(array $entry): bool => $entry['id'] === $trip['id']))[0];
    $equal('Editable trip list includes saved addresses', [$listedTrip['origin_address'], $listedTrip['destination_address']], ['Origin fixture', 'Destination fixture']);
    $editorTrip = array_values(array_filter($request('/trips?property_id=6&year=2024', session: 'finance-editor')['trips'], static fn(array $entry): bool => $entry['id'] === $trip['id']))[0];
    $equal('Other editors cannot see a trip owner’s private origin', $editorTrip['origin_address'], null);
    $request('/trips', 404, 'POST', [...$tripInput, 'copy_trip_id' => $trip['id']], 'finance-editor');
    $copiedTrip = $request('/trips', 201, 'POST', [
        ...$tripInput, 'trip_date' => '2024-06-05', 'purpose' => 'Copied maintenance', 'copy_trip_id' => $trip['id'],
    ]);
    $copiedEntry = array_values(array_filter($request('/trips?property_id=6&year=2024')['trips'], static fn(array $entry): bool => $entry['id'] === $copiedTrip['id']))[0];
    $equal('Copied trip reuses saved addresses and prefilled details', [
        $copiedEntry['origin_address'], $copiedEntry['destination_address'], $copiedEntry['purpose'],
        (float)$copiedEntry['outbound_km'], (float)$copiedEntry['return_km'], $copiedEntry['distance_note'],
    ], ['Origin fixture', 'Destination fixture', 'Copied maintenance', 125.25, 126.5, 'Odometer fixture']);
    $request('/trips/' . $copiedTrip['id'], 200, 'DELETE');
    $returnOnlyTrip = $request('/trips', 201, 'POST', [...$tripInput, 'trip_type' => 'return', 'outbound_km' => 0, 'return_km' => 50.75]);
    $returnOnly = $request('/tax/euer?property_id=6&year=2024')['trips']['entries'];
    $returnOnlyEntry = array_values(array_filter($returnOnly, static fn(array $entry): bool => $entry['id'] === $returnOnlyTrip['id']))[0];
    $equal('Manual return-only trip stores no outbound distance', $returnOnlyEntry['outbound_km'], 0.0);
    $equal('Manual return-only trip stores return distance', $returnOnlyEntry['return_km'], 50.75);
    $equal('Legacy trip without separate return date defaults to same day', $returnOnlyEntry['return_date'], '2024-02-29');
    $request('/trips/' . $returnOnlyTrip['id'], 200, 'DELETE');
    $multiDayTrip = $request('/trips', 201, 'POST', [...$tripInput, 'return_date' => '2024-03-02']);
    $db->exec("INSERT INTO documents (id, user_id, property_id, document_type, description, document_date, storage_key, original_name, mime_type) VALUES
        (41, 1, 6, 'Rechnung', 'Baumarkt', '2024-03-01', 'fixture.pdf', 'Baumarkt.pdf', 'application/pdf'),
        (42, 2, 3, 'Rechnung', 'Other property', '2024-03-01', 'other.pdf', 'Other.pdf', 'application/pdf')");
    $request('/trips/' . $multiDayTrip['id'] . '/evidence', 422, 'POST', [
        'evidence_type' => 'receipt', 'evidence_date' => '2024-03-01', 'description' => 'Wrong property document',
        'amount' => 10, 'document_id' => 42,
    ]);
    $evidence = $request('/trips/' . $multiDayTrip['id'] . '/evidence', 201, 'POST', [
        'evidence_type' => 'receipt', 'evidence_date' => '2024-03-01', 'description' => 'Material für Reparatur',
        'amount' => 87.45, 'document_id' => 41,
    ]);
    $multiDayReport = $request('/tax/euer?property_id=6&year=2024')['trips'];
    $multiDayEntry = array_values(array_filter($multiDayReport['entries'], static fn(array $entry): bool => $entry['id'] === $multiDayTrip['id']))[0];
    $equal('Trip return date can differ from outbound date', $multiDayEntry['return_date'], '2024-03-02');
    $equal('Trip evidence appears with document metadata in report', $multiDayEntry['evidence'][0]['document_name'], 'Baumarkt.pdf');
    $equal('Trip evidence appears in advisor evidence export data', $multiDayReport['evidence'][0]['document_name'], 'Baumarkt.pdf');
    $equal('Trip evidence amount is preserved', $multiDayEntry['evidence'][0]['amount'], 87.45);
    $listedEvidence = $request('/trips?property_id=6&year=2024')['trips'];
    $listedMultiDay = array_values(array_filter($listedEvidence, static fn(array $entry): bool => $entry['id'] === $multiDayTrip['id']))[0];
    $equal('Trip list includes associated evidence', $listedMultiDay['evidence'][0]['description'], 'Material für Reparatur');
    $request('/trips/' . $multiDayTrip['id'] . '/evidence/' . $evidence['id'], 200, 'PUT', [
        'evidence_type' => 'proof', 'evidence_date' => '2024-03-02', 'description' => 'Handwerkertermin bestätigt',
        'amount' => null, 'document_id' => 41,
    ]);
    $equal('Trip evidence can be updated', $request('/trips/' . $multiDayTrip['id'] . '/evidence')['evidence'][0]['description'], 'Handwerkertermin bestätigt');
    $request('/trips/' . $multiDayTrip['id'] . '/evidence/' . $evidence['id'], 200, 'DELETE');
    $equal('Trip evidence can be deleted', $request('/trips/' . $multiDayTrip['id'] . '/evidence')['evidence'], []);
    $request('/trips/' . $multiDayTrip['id'], 200, 'PUT', [
        'trip_date' => '2024-02-28', 'return_date' => '2024-03-03', 'purpose' => 'Updated property maintenance',
        'trip_type' => 'round_trip', 'distance_source' => 'manual', 'outbound_km' => 130, 'return_km' => 131,
        'distance_note' => 'Updated odometer',
    ]);
    $editedTrip = array_values(array_filter($request('/trips?property_id=6&year=2024')['trips'], static fn(array $entry): bool => $entry['id'] === $multiDayTrip['id']))[0];
    $equal('Trip details can be edited', [$editedTrip['trip_date'], $editedTrip['return_date'], $editedTrip['purpose']], ['2024-02-28', '2024-03-03', 'Updated property maintenance']);
    $equal('Trip distance can be edited', [(float)$editedTrip['outbound_km'], (float)$editedTrip['return_km']], [130, 131]);
    $request('/trips/' . $multiDayTrip['id'], 422, 'PUT', [
        'trip_date' => '2024-03-04', 'return_date' => '2024-03-03', 'purpose' => 'Invalid dates',
        'trip_type' => 'round_trip', 'distance_source' => 'manual', 'outbound_km' => 10, 'return_km' => 10,
        'distance_note' => 'Odometer',
    ]);
    $request('/trips', 422, 'POST', [...$tripInput, 'return_date' => '2024-02-28']);
    $request('/trips', 422, 'POST', [...$tripInput, 'distance_note' => '']);
    $request('/trips', 422, 'POST', [...$tripInput, 'outbound_km' => -1]);
    $request('/trips', 422, 'POST', [...$tripInput, 'trip_date' => '2024-02-30']);
    $request('/trips', 403, 'POST', [...$tripInput, 'property_id' => 3]);
    $request('/trips', 422, 'POST', [...$tripInput, 'distance_source' => 'route']);
    $equal('Route providers require configured server keys', $request('/trips/route/providers')['providers'], ['google' => false, 'openrouteservice' => false]);
    $request('/trips/route', 422, 'POST', ['property_id' => 6, 'provider' => 'google']);
    $request('/trips/route', 422, 'POST', ['property_id' => 6, 'provider' => 'openrouteservice']);
    $request('/trips?property_id=3', 403);
    $request('/trips?year=invalid', 422);
    $equal('Trips are not paid expense transactions', $request('/tax/euer?property_id=6&year=2024')['expenses'], 0);
    $request('/properties/6/travel-origin', 200, 'PUT', ['origin_address' => 'Changed fixture']);
    $historicEntries = $request('/tax/euer?property_id=6&year=2024')['trips']['entries'];
    $historicEntry = array_values(array_filter($historicEntries, static fn(array $entry): bool => $entry['id'] === $trip['id']))[0];
    $equal('Historic trip remains unchanged after address update', $historicEntry['km'], 251.75);
    $equal('Historic origin snapshot preserved internally', $db->query('SELECT origin_address FROM property_trips WHERE id = ' . (int)$trip['id'])->fetchColumn(), 'Origin fixture');

    session_id('finance-viewer'); session_start();
    $_SESSION['user'] = ['id' => 2]; $_SESSION['csrf'] = 'fixture-csrf';
    session_write_close();
    $db->exec("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (1, 2, 'viewer')");
    $equal('Shared viewers cannot see owner origin', $request('/properties/6/travel-origin', 200, 'GET', null, 'finance-viewer')['origin_address'], '');
    $equal('Shared viewer trip list excludes origin addresses', isset($request('/trips?property_id=6&year=2024', 200, 'GET', null, 'finance-viewer')['trips'][0]['origin_address']), false);
    $request('/trips/' . $trip['id'], 403, 'DELETE', null, 'finance-viewer');
    $request('/trips/' . $multiDayTrip['id'] . '/evidence', 403, 'POST', ['evidence_type' => 'proof', 'evidence_date' => '2024-03-02', 'description' => 'Forbidden'], 'finance-viewer');
    $request('/trips/' . $multiDayTrip['id'], 403, 'PUT', ['trip_date' => '2024-03-01'], 'finance-viewer');
    $request('/properties/6/travel-origin', 403, 'PUT', ['origin_address' => 'Viewer write'], 'finance-viewer');
    $request('/trips/' . $trip['id'], 200, 'DELETE');
    $request('/trips/' . $multiDayTrip['id'], 200, 'DELETE');
    $equal('Deleted erroneous trip removed from report', $request('/tax/euer?property_id=6&year=2024')['trips']['annual']['count'], 0);
    $crossYearTrip = $request('/trips', 201, 'POST', [
        ...$tripInput, 'trip_date' => '2024-12-31', 'return_date' => '2025-01-02',
        'purpose' => 'Cross-year trip', 'outbound_km' => 20, 'return_km' => 30,
    ]);
    $report2024 = $request('/tax/euer?property_id=6&year=2024')['trips'];
    $report2025 = $request('/tax/euer?property_id=6&year=2025')['trips'];
    $trip2024 = array_values(array_filter($report2024['entries'], static fn(array $entry): bool => $entry['id'] === $crossYearTrip['id']))[0];
    $trip2025 = array_values(array_filter($report2025['entries'], static fn(array $entry): bool => $entry['id'] === $crossYearTrip['id']))[0];
    $equal('Cross-year report allocates outbound leg to its year', $trip2024['reported_km'], 20);
    $equal('Cross-year report allocates return leg to its year', $trip2025['reported_km'], 30);
    $equal('Cross-year return mileage groups in January', $report2025['monthly'][0]['km'], 30);
    $equal('Cross-year return date keeps trip visible in that year', count($request('/trips?property_id=6&year=2025')['trips']), 1);
    $request('/trips/' . $crossYearTrip['id'], 200, 'DELETE');
    $request('/trips', 422, 'POST', [...$tripInput, 'outbound_km' => 0.001]);
    session_id('finance-regression'); session_start();
    $_SESSION['travel_routes'][6] = ['outbound_km' => 200.25, 'return_km' => 202.5, 'origin_address' => 'Changed fixture', 'address' => 'Destination fixture', 'provider' => 'google', 'expires' => time() + 600];
    session_write_close();
    $routedTrip = $request('/trips', 201, 'POST', [...$tripInput, 'distance_source' => 'route', 'route_provider' => 'google', 'round_trip' => false, 'outbound_km' => 9999, 'return_km' => 9999]);
    $routed = $request('/tax/euer?property_id=6&year=2024')['trips'];
    $equal('Route distance uses server result not forged client km', $routed['annual']['km'], 200.25);
    $equal('Trip records selected routing provider', $routed['entries'][0]['route_provider'], 'google');
    $equal('One-way trip excludes return km', $routed['entries'][0]['return_km'], 0);
    $copiedRouteTrip = $request('/trips', 201, 'POST', [
        ...$tripInput, 'trip_date' => '2024-07-07', 'distance_source' => 'route', 'route_provider' => 'google', 'round_trip' => false,
        'outbound_km' => 9999, 'return_km' => 9999, 'copy_trip_id' => $routedTrip['id'],
    ]);
    $copiedRouteEntry = array_values(array_filter($request('/tax/euer?property_id=6&year=2024')['trips']['entries'], static fn(array $entry): bool => $entry['id'] === $copiedRouteTrip['id']))[0];
    $equal('Copied Google Maps trip reuses saved route kilometers', [(float)$copiedRouteEntry['outbound_km'], (float)$copiedRouteEntry['return_km']], [200.25, 0.0]);
    $copiedRouteListEntry = array_values(array_filter($request('/trips?property_id=6&year=2024')['trips'], static fn(array $entry): bool => $entry['id'] === $copiedRouteTrip['id']))[0];
    $equal('Copied Google Maps trip reuses saved addresses', [$copiedRouteListEntry['origin_address'], $copiedRouteListEntry['destination_address']], ['Changed fixture', 'Destination fixture']);
    $equal('Copied trip preserves route provider', $copiedRouteListEntry['route_provider'], 'google');
    $request('/trips/' . $copiedRouteTrip['id'], 200, 'DELETE');
    $returnRouteTrip = $request('/trips', 201, 'POST', [...$tripInput, 'trip_type' => 'return', 'distance_source' => 'route', 'route_provider' => 'google', 'outbound_km' => 9999, 'return_km' => 9999]);
    $returnRoute = $request('/tax/euer?property_id=6&year=2024')['trips']['entries'];
    $returnRouteEntry = array_values(array_filter($returnRoute, static fn(array $entry): bool => $entry['id'] === $returnRouteTrip['id']))[0];
    $equal('Route-only return stores no outbound distance', $returnRouteEntry['outbound_km'], 0.0);
    $equal('Route-only return uses server return distance', $returnRouteEntry['return_km'], 202.5);
    $request('/trips/' . $returnRouteTrip['id'], 200, 'DELETE');
    session_id('finance-regression'); session_start();
    $_SESSION['travel_routes'][6] = ['outbound_km' => 80.5, 'return_km' => 81.25, 'origin_address' => 'Changed fixture', 'address' => 'Destination fixture', 'provider' => 'openrouteservice', 'expires' => time() + 600];
    session_write_close();
    $orsTrip = $request('/trips', 201, 'POST', [...$tripInput, 'trip_date' => '2024-07-08', 'distance_source' => 'route', 'route_provider' => 'openrouteservice']);
    $orsListedTrips = $request('/trips?property_id=6&year=2024')['trips'];
    $orsListedTrip = array_values(array_filter($orsListedTrips, static fn(array $entry): bool => $entry['id'] === $orsTrip['id']))[0];
    $equal('OpenRouteService provider is persisted in trip history', $orsListedTrip['route_provider'], 'openrouteservice');
    $orsTaxTrips = $request('/tax/euer?property_id=6&year=2024')['trips']['entries'];
    $orsTaxTrip = array_values(array_filter($orsTaxTrips, static fn(array $entry): bool => $entry['id'] === $orsTrip['id']))[0];
    $equal('OpenRouteService provider is preserved in tax report', $orsTaxTrip['route_provider'], 'openrouteservice');
    $request('/trips/' . $orsTrip['id'], 200, 'DELETE');
    $db->exec("UPDATE properties SET address = 'Changed destination' WHERE id = 6");
    $request('/trips', 422, 'POST', [...$tripInput, 'distance_source' => 'route']);
    $request('/trips/' . $routedTrip['id'], 200, 'DELETE');
    $equal('Prior route entries survive destination update until deletion', $request('/trips?property_id=6&year=2024')['trips'], []);

    putenv('GOOGLE_MAPS_API_KEY=test-fixture-not-a-real-key');
    $equal('Google Maps availability follows configured key', configured_route_providers()['google'], true);
    $diagnostic = google_route_failure_message(
        json_encode(['error' => ['status' => 'PERMISSION_DENIED', 'message' => 'Key test-fixture-not-a-real-key rejected.']]),
        ['HTTP/1.1 403 Forbidden'],
        'test-fixture-not-a-real-key'
    );
    $equal('Google route error includes HTTP status and API status', str_contains($diagnostic, 'HTTP 403 · PERMISSION_DENIED'), true);
    $equal('Google route error includes redacted provider detail', str_contains($diagnostic, 'Key [geschwärzt] rejected.'), true);
    $equal('Google route error never returns API key', str_contains($diagnostic, 'test-fixture-not-a-real-key'), false);
    $payloads = [];
    $route = calculate_property_route('Origin fixture', 'Destination fixture', static function (array $payload, string $key) use (&$payloads): array {
        $payloads[] = $payload;
        return ['routes' => [['distanceMeters' => count($payloads) === 1 ? 125255 : 127504]]];
    });
    $equal('Google distance converted meters to kilometers', $route, ['outbound_km' => 125.26, 'return_km' => 127.50]);
    $equal('Google route reverses origin for independent return', $payloads[1]['origin']['address'], 'Destination fixture');
    $equal('Google route uses driving not straight-line distance', $payloads[0]['travelMode'], 'DRIVE');
    try {
        calculate_property_route('a', 'b', static fn(): array => ['routes' => []]);
        throw new LogicException('Missing route was not rejected');
    } catch (RuntimeException $error) {
        $equal('Google no-route is explicit error', str_contains($error->getMessage(), 'keine gültige'), true);
    }
    putenv('OPENROUTESERVICE_API_KEY=test-ors-fixture-key');
    $equal('OpenRouteService availability follows configured key', configured_route_providers()['openrouteservice'], true);
    $equal('Both route providers are available when both keys are configured', configured_route_providers(), ['google' => true, 'openrouteservice' => true]);
    $orsCalls = [];
    $orsRoute = calculate_openrouteservice_route('Origin fixture', 'Destination fixture', static function (string $origin, string $destination, string $key) use (&$orsCalls): array {
        $orsCalls = [$origin, $destination, $key];
        return ['outbound_km' => 120.126, 'return_km' => 121.254];
    });
    $equal('OpenRouteService route rounds server distances', $orsRoute, ['outbound_km' => 120.13, 'return_km' => 121.25]);
    $equal('OpenRouteService receives the private key only server-side', $orsCalls, ['Origin fixture', 'Destination fixture', 'test-ors-fixture-key']);
    $geocodeUrl = '';
    $geocoded = openrouteservice_geocode('Badeweg 8, 18181 Graal-Müritz', 'test-ors-fixture-key', static function (string $url, string $key) use (&$geocodeUrl): array {
        $geocodeUrl = $url;
        return ['features' => [['geometry' => ['coordinates' => [12.35, 54.25]]]]];
    });
    parse_str((string)parse_url($geocodeUrl, PHP_URL_QUERY), $geocodeQuery);
    $equal('OpenRouteService geocoding uses HeiGIT Pelias endpoint', parse_url($geocodeUrl, PHP_URL_SCHEME) . '://' . parse_url($geocodeUrl, PHP_URL_HOST) . parse_url($geocodeUrl, PHP_URL_PATH), 'https://api.heigit.org/pelias/v1/search');
    $equal('OpenRouteService geocoding is constrained to Germany', $geocodeQuery['boundary_country'] ?? null, 'DE');
    $equal('OpenRouteService API key is not exposed in geocoding URL', isset($geocodeQuery['api_key']), false);
    $equal('OpenRouteService geocoding preserves longitude/latitude coordinates', $geocoded, [12.35, 54.25]);
    $directionsRequest = [];
    $distance = openrouteservice_distance([13.4, 52.5], [12.35, 54.25], 'test-ors-fixture-key', static function (string $url, string $key, array $payload) use (&$directionsRequest): array {
        $directionsRequest = [$url, $key, $payload];
        return ['routes' => [['summary' => ['distance' => 225432]]]];
    });
    $equal('OpenRouteService directions uses HeiGIT endpoint and preserves coordinate order', $directionsRequest, [
        'https://api.heigit.org/openrouteservice/v2/directions/driving-car/json',
        'test-ors-fixture-key',
        ['coordinates' => [[13.4, 52.5], [12.35, 54.25]]],
    ]);
    $equal('OpenRouteService distance converts meters to kilometers', $distance, 225.43);
    $distanceError = openrouteservice_failure_message(400, ['error' => ['message' => 'Request parameters exceed the server configuration limits. The approximated route distance must not be greater than 6000000.0 meters.']], 'test-ors-fixture-key');
    $equal('OpenRouteService route limit explains likely geocoding mismatch', str_contains($distanceError, 'Adressen vermutlich einem falschen Ort'), true);
    putenv('OPENROUTESERVICE_API_KEY');
    putenv('GOOGLE_MAPS_API_KEY');
    echo "$checks finance API regression checks passed.\n";
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db = null;
    foreach (glob($directory . '/*') as $file) {
        unlink($file);
    }
    rmdir($directory);
}
