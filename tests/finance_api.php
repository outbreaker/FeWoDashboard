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
    $request = static function (string $path) use ($address): array {
        $context = stream_context_create(['http' => ['header' => 'Cookie: PHPSESSID=finance-regression', 'timeout' => 5]]);
        $response = file_get_contents('http://' . $address . '/api' . $path, false, $context);
        if ($response === false) {
            throw new RuntimeException('API request failed: ' . $path);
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
