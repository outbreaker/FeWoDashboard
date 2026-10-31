<?php
declare(strict_types=1);

require __DIR__ . '/../public/api/bootstrap.php';
require __DIR__ . '/../public/api/finance_helpers.php';

$directory = sys_get_temp_dir() . '/fewo-finance-' . bin2hex(random_bytes(8));
mkdir($directory, 0700);
$server = null;
$db = null;
$checks = 0;
try {
    $db = new PDO('sqlite:' . $directory . '/database.sqlite');
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    foreach (glob(__DIR__ . '/../database/migrations/*.sqlite.sql') as $migration) {
        $db->exec((string)file_get_contents($migration));
    }
    $month = date('Y-m');
    $date = $month . '-01';
    $db->exec("INSERT INTO users (id, email, password_hash, name, account_status) VALUES (1, 'fixture@example.test', '', 'Fixture', 'active'), (2, 'other@example.test', '', 'Other', 'active')");
    $db->exec("INSERT INTO properties (id, user_id, name) VALUES (1, 1, 'First'), (2, 1, 'Second'), (3, 2, 'Private')");
    $db->exec("INSERT INTO loans (user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date) VALUES (1, 1, 'Fixture bank', 100000, 0, 0, 120, 1400, '$date'), (2, 3, 'Private bank', 100000, 0, 0, 120, 9999, '$date')");
    $db->exec("INSERT INTO recurring_expenses (user_id, property_id, category, amount, interval_months, start_date) VALUES (1, 1, 'Electricity', 50, 1, '$date')");
    $db->exec("INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date) VALUES (1, 1, 'income', 'Rent', 1300, '$date'), (1, 1, 'expense', 'Repair', 50, '$date'), (1, 2, 'income', 'Rent', 300, '$date'), (1, 2, 'expense', 'Repair', 100, '$date'), (2, 3, 'income', 'Rent', 9999, '$date')");

    ini_set('session.save_path', $directory);
    session_id('finance-regression');
    session_start();
    $_SESSION['user'] = ['id' => 1];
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
        array_merge(getenv(), ['DB_DRIVER' => 'sqlite', 'DB_DATABASE' => $directory . '/database.sqlite', 'XDEBUG_MODE' => 'off'])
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
    $request = static function (string $path, int $expectedStatus = 200) use ($address): array {
        $context = stream_context_create(['http' => ['header' => 'Cookie: PHPSESSID=finance-regression', 'timeout' => 5, 'ignore_errors' => true]]);
        $response = file_get_contents('http://' . $address . '/api' . $path, false, $context);
        if ($response === false) {
            throw new RuntimeException('API request failed: ' . $path);
        }
        $headers = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : $http_response_header;
        if (!str_contains($headers[0] ?? '', " $expectedStatus ")) {
            throw new RuntimeException('Unexpected HTTP status: ' . ($headers[0] ?? 'none'));
        }
        return json_decode($response, true, 512, JSON_THROW_ON_ERROR);
    };
    $equal = static function (string $label, mixed $actual, mixed $expected) use (&$checks): void {
        if ($actual != $expected) {
            throw new RuntimeException($label . ': expected ' . json_encode($expected) . ', got ' . json_encode($actual));
        }
        $checks++;
    };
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

    $equal('January 31 installment is clamped in February', scheduled_month_date('2026-01-31', 1)->format('Y-m-d'), '2026-02-28');
    $equal('Clamping does not drift in March', scheduled_month_date('2026-01-31', 2)->format('Y-m-d'), '2026-03-31');
    $db->exec("INSERT INTO recurring_expenses (user_id, property_id, category, amount, interval_months, start_date, end_date) VALUES (1, 2, 'Quarterly', 70, 3, '2026-01-31', '2026-07-30')");
    $rows = fixed_expense_rows($db, '2', '2026-01-01', '2026-12-31');
    $equal('Quarterly intervals and exact end date', array_column($rows, 'transaction_date'), ['2026-01-31', '2026-04-30']);
    $equal('Partial range excludes costs before start', fixed_expense_rows($db, '2', '2026-02-01', '2026-04-29'), []);
    $db->exec("INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (1, 1, '$month-15', 500)");
    $equal('Special payment uses its own date', array_sum(array_column(fixed_expense_rows($db, '1', "$month-15", "$month-15"), 'total')), 500);
    $equal('Month includes special payment once', fixed_costs_by_month($db, '1', $month, $month)[$month]['loans'], 1900);

    $db->exec("INSERT INTO properties (id, user_id, name, purchase_price, building_share, depreciation_rate, purchase_date) VALUES (4, 1, 'Tax cottage', 100000.63, 80, 2.3, '2026-04-15'), (5, 1, 'Fully depreciated', 100, 100, 100, '2000-01-01')");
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
    $equal('Tax report property identity', $report['properties'], [['id' => 4, 'name' => 'Tax cottage']]);
    $equal('Tax income includes full year only', $report['income'], 1010.20);
    $equal('Tax expenses deduplicate property tax', $report['expenses'], 700.22);
    $equal('Tax expenses exclude principal and unsplit installments', $report['deductible_expenses'], 200.15);
    $equal('Tax interest excludes loan forecasts', $report['interest_expenses'], 70.02);
    $equal('Tax report includes all paid items', count($report['entries']), 8);
    $equal('Tax report contains December 31 item', $report['entries'][7]['description'], 'Last annual item');
    $equal('Tax categories combine both tax sources', array_values(array_filter($report['categories'], static fn(array $row): bool => $row['category'] === 'Grundsteuer'))[0]['total'], 100.12);
    $equal('AfA starts in purchase month', array_slice($report['afa'][0]['months'], 0, 3), [0, 0, 0]);
    $equal('AfA purchase year is prorated', $report['afa_total'], 1380.01);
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
    $equal('Tax result deducts AfA once', $report['taxable_result_after_afa'], -569.96);
    $equal('Before purchase no AfA', $request('/tax/euer?property_id=4&year=2025')['afa_total'], 0);
    $equal('Fully depreciated property has zero current AfA', $request('/tax/euer?property_id=5&year=2026')['afa_total'], 0);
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
