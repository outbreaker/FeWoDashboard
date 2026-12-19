<?php
declare(strict_types=1);

function handle_dashboard_export_routes(string $path, string $method, PDO $db, array $user, string $visiblePropertySql, callable $queryInt): void
{
    if ($path === '/dashboard' && $method === 'GET') {
        $propertyId = $queryInt('property_id') ?: null;
        $today = new DateTimeImmutable('today');
        $year = $queryInt('year');
        $month = $queryInt('month');
        $year = $year !== false && $year !== null && $year >= 2000 && $year <= 2100 ? $year : (int)$today->format('Y');
        $month = $month !== false && $month !== null && $month >= 1 && $month <= 12 ? $month : (int)$today->format('m');
        $monthStart = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $currentMonth = $monthStart->format('Y-m-d');
        $nextMonth = $monthStart->modify('+1 month')->format('Y-m-d');
        $yearStart = $monthStart->setDate($year, 1, 1)->format('Y-m-d');
        $nextYear = $monthStart->setDate($year + 1, 1, 1)->format('Y-m-d');
        $query = "SELECT
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date = CURRENT_DATE THEN amount ELSE 0 END), 0) AS income_today,
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS income_month,
            COALESCE(SUM(CASE WHEN kind = 'expense' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS expense_month,
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS income_year,
            COALESCE(SUM(CASE WHEN kind = 'expense' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS expense_year
            FROM transactions WHERE property_id IN ({$propertyFilter})";
        $statement = $db->prepare($query);
        $params = [$currentMonth, $nextMonth, $currentMonth, $nextMonth, $yearStart, $nextYear, $yearStart, $nextYear];
        $statement->execute($params);
        $totals = $statement->fetch();

        $fixedCosts = fixed_costs_by_month($db, $propertyFilter, sprintf('%04d-01', $year), sprintf('%04d-12', $year));
        $monthKey = $monthStart->format('Y-m');
        $totals['expense_booked_month'] = $totals['expense_month'];
        $totals['expense_recurring_month'] = round($fixedCosts[$monthKey]['recurring'], 2);
        $totals['expense_loans_month'] = round($fixedCosts[$monthKey]['loans'], 2);
        $totals['expense_month'] = round((float)$totals['expense_month'] + $totals['expense_recurring_month'] + $totals['expense_loans_month'], 2);
        $totals['expense_recurring_year'] = round(array_sum(array_column($fixedCosts, 'recurring')), 2);
        $totals['expense_loans_year'] = round(array_sum(array_column($fixedCosts, 'loans')), 2);
        $totals['expense_year'] = round((float)$totals['expense_year'] + $totals['expense_recurring_year'] + $totals['expense_loans_year'], 2);

        $balanceQuery = "SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount ELSE -amount END), 0) AS profit FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date <= ?";
        $balance = $db->prepare($balanceQuery);
        $balance->execute([$today->format('Y-m-d')]);
        $totals['profit'] = $balance->fetchColumn();
        $firstFixed = $db->query("SELECT MIN(d) FROM (SELECT start_date AS d FROM loans WHERE closed_on IS NULL AND property_id IN ({$propertyFilter}) UNION ALL SELECT start_date FROM recurring_expenses WHERE active = 1 AND property_id IN ({$propertyFilter})) x")->fetchColumn();
        if ($firstFixed) {
            $fixedToDate = fixed_expense_rows($db, $propertyFilter, (string)$firstFixed, $today->format('Y-m-d'));
            $totals['profit'] = round((float)$totals['profit'] - array_sum(array_column($fixedToDate, 'total')), 2);
        }

        $loanQuery = "SELECT COALESCE(SUM(l.principal), 0) AS loan_balance FROM loans l WHERE l.closed_on IS NULL AND l.property_id IN ({$propertyFilter})";
        $loans = $db->query($loanQuery);
        $totals['loan_balance'] = $loans->fetchColumn();

        $chartStart = (new DateTimeImmutable('first day of this month'))->modify('-11 months')->format('Y-m-d');
        $monthExpression = getenv('DB_DRIVER') === 'sqlite'
            ? "strftime('%Y-%m', transaction_date)"
            : "DATE_FORMAT(transaction_date, '%Y-%m')";
        $monthlyQuery = "SELECT {$monthExpression} AS month, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date <= ? GROUP BY month, kind ORDER BY month";
        $monthly = $db->prepare($monthlyQuery);
        $monthly->execute([$chartStart, $today->format('Y-m-d')]);
        $monthlyRows = [];
        foreach ($monthly->fetchAll() as $row) {
            $monthlyRows[$row['month'] . ':' . $row['kind']] = $row;
        }
        foreach (fixed_expense_rows($db, $propertyFilter, $chartStart, $today->format('Y-m-d')) as $row) {
            $period = substr($row['transaction_date'], 0, 7);
            $key = $period . ':expense';
            $monthlyRows[$key] ??= ['month' => $period, 'kind' => 'expense', 'total' => 0.0];
            $monthlyRows[$key]['total'] = round((float)$monthlyRows[$key]['total'] + $row['total'], 2);
        }
        ksort($monthlyRows);
        respond(['totals' => $totals, 'monthly' => array_values($monthlyRows)]);
    }

    if ($path === '/export.csv' && $method === 'GET') {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="finanzen.csv"');
        header('Cache-Control: no-store');
        $output = fopen('php://output', 'w');
        fwrite($output, "\xEF\xBB\xBF");
        fputcsv($output, ['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Label', 'Betrag', 'Beschreibung'], ';');
        $exportLabels = [];
        $labelStatement = $db->query("SELECT tl.transaction_id, tl.label FROM transaction_labels tl JOIN transactions t ON t.id = tl.transaction_id WHERE t.property_id IN ({$visiblePropertySql}) ORDER BY tl.position, tl.label");
        while ($labelRow = $labelStatement->fetch()) {
            $exportLabels[$labelRow['transaction_id']][] = $labelRow['label'];
        }
        $statement = $db->query("SELECT t.transaction_date, p.name, t.kind, t.category, t.label, t.amount, t.description, t.id FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.property_id IN ({$visiblePropertySql}) ORDER BY t.transaction_date DESC");
        while ($row = $statement->fetch(PDO::FETCH_NUM)) {
            $transactionId = array_pop($row);
            $row[4] = implode(', ', $exportLabels[$transactionId] ?? []);
            $row[2] = $row[2] === 'income' ? 'Einnahme' : 'Ausgabe';
            foreach ([1, 3, 4, 6] as $index) {
                if (preg_match('/^[\x00-\x20]*[=+\-@]/', (string)$row[$index])) {
                    $row[$index] = "'" . $row[$index];
                }
            }
            fputcsv($output, $row, ';');
        }
        fclose($output);
        exit;
    }
}
