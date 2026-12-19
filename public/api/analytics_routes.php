<?php
declare(strict_types=1);

function handle_analytics_forecast_routes(string $path, string $method, PDO $db, array $user, string $visiblePropertySql, array $queryParams, callable $queryInt): void
{
    if ($path === '/analytics' && $method === 'GET') {
        $group = $queryParams['group'] ?? 'month';
        if (!in_array($group, ['day', 'week', 'month', 'quarter', 'year'], true)) {
            respond(['error' => 'Ungültige Zeitgruppierung.'], 422);
        }
        $from = $queryParams['from'] ?? (new DateTimeImmutable('first day of this month'))->modify('-11 months')->format('Y-m-d');
        $to = $queryParams['to'] ?? (new DateTimeImmutable('today'))->format('Y-m-d');
        if (!valid_date($from) || !valid_date($to) || $from > $to
            || (new DateTimeImmutable($from))->diff(new DateTimeImmutable($to))->days > 3660) {
            respond(['error' => 'Bitte wählen Sie einen gültigen Zeitraum bis maximal zehn Jahre.'], 422);
        }
        $propertyId = $queryInt('property_id') ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $query = "SELECT transaction_date, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date <= ?";
        $params = [$from, $to];
        $query .= ' GROUP BY transaction_date, kind ORDER BY transaction_date';
        $statement = $db->prepare($query);
        $statement->execute($params);
        $rows = [];
        foreach ($statement->fetchAll() as $row) {
            $rows[] = [(string)$row['transaction_date'], $row['kind'], (float)$row['total']];
        }
        $fixedTo = $to;
        $toDate = new DateTimeImmutable($to);
        $today = new DateTimeImmutable('today');
        $samePeriod = match ($group) {
            'month' => $toDate->format('Y-m') === $today->format('Y-m'),
            'quarter' => $toDate->format('Y') === $today->format('Y')
                && (int)ceil((int)$toDate->format('n') / 3) === (int)ceil((int)$today->format('n') / 3),
            'year' => $toDate->format('Y') === $today->format('Y'),
            default => false,
        };
        if ($samePeriod) {
            $fixedTo = match ($group) {
                'month' => $toDate->modify('last day of this month')->format('Y-m-d'),
                'quarter' => $toDate->setDate((int)$toDate->format('Y'), (int)ceil((int)$toDate->format('n') / 3) * 3, 1)
                    ->modify('last day of this month')->format('Y-m-d'),
                'year' => $toDate->format('Y') . '-12-31',
                default => $to,
            };
        }
        foreach (fixed_expense_rows($db, $propertyFilter, $from, $fixedTo) as $row) {
            $rows[] = [$row['transaction_date'], $row['kind'], $row['total']];
        }
        $points = [];
        foreach ($rows as [$rowDate, $rowKind, $rowTotal]) {
            $date = new DateTimeImmutable($rowDate);
            $key = match ($group) {
                'day' => $date->format('Y-m-d'),
                'week' => $date->setISODate((int)$date->format('o'), (int)$date->format('W'))->format('Y-m-d'),
                'month' => $date->format('Y-m'),
                'quarter' => $date->format('Y') . '-Q' . (string)ceil((int)$date->format('n') / 3),
                'year' => $date->format('Y'),
            };
            $points[$key] ??= ['period' => $key, 'income' => 0.0, 'expense' => 0.0];
            $points[$key][$rowKind] += $rowTotal;
        }
        ksort($points);
        foreach ($points as &$point) {
            $point['income'] = round($point['income'], 2);
            $point['expense'] = round($point['expense'], 2);
        }
        unset($point);
        respond(['from' => $from, 'to' => $to, 'group' => $group, 'points' => array_values($points)]);
    }

    if ($path === '/forecast' && $method === 'GET') {
        $forecastMethod = $queryParams['method'] ?? 'average';
        if (!in_array($forecastMethod, ['average', 'seasonal', 'ai'], true)) {
            respond(['error' => 'Ungültiges Prognoseverfahren.'], 422);
        }
        $forecastYears = isset($queryParams['years']) ? filter_var($queryParams['years'], FILTER_VALIDATE_INT) : 3;
        if ($forecastYears === false || $forecastYears < 1 || $forecastYears > 5) {
            respond(['error' => 'Bitte wählen Sie einen Prognosezeitraum zwischen einem und fünf Jahren.'], 422);
        }
        $propertyId = $queryInt('property_id') ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $propertyFilter = $propertyId === null ? $visiblePropertySql : (string)$propertyId;
        $query = "SELECT DATE_FORMAT(transaction_date, '%Y-%m') AS period, MONTH(transaction_date) AS month_number, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date < ? GROUP BY period, month_number, kind ORDER BY period";
        if (getenv('DB_DRIVER') === 'sqlite') {
            $query = "SELECT strftime('%Y-%m', transaction_date) AS period, CAST(strftime('%m', transaction_date) AS INTEGER) AS month_number, kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date < ? GROUP BY period, month_number, kind ORDER BY period";
        }
        $since = (new DateTimeImmutable('first day of this month'))->modify('-35 months')->format('Y-m-d');
        $params = [$since, (new DateTimeImmutable('first day of next month'))->format('Y-m-d')];
        $statement = $db->prepare($query);
        $statement->execute($params);
        $history = [];
        $historyEnd = (new DateTimeImmutable('first day of next month'))->setTime(0, 0);
        for ($month = new DateTimeImmutable($since); $month < $historyEnd; $month = $month->modify('+1 month')) {
            $period = $month->format('Y-m');
            $history[$period] = ['month_number' => (int)$month->format('n'), 'income' => 0.0, 'expense' => 0.0];
        }
        $firstHistoryPeriod = null;
        foreach ($statement->fetchAll() as $row) {
            $period = (string)$row['period'];
            if (isset($history[$period])) {
                $history[$period][$row['kind']] = (float)$row['total'];
                $firstHistoryPeriod ??= $period;
            }
        }
        if ($firstHistoryPeriod !== null) {
            $history = array_filter(
                $history,
                static fn(string $period): bool => $period >= $firstHistoryPeriod,
                ARRAY_FILTER_USE_KEY
            );
        } else {
            $history = [];
        }
        foreach (fixed_expense_rows($db, $propertyFilter, $since, $historyEnd->modify('-1 day')->format('Y-m-d')) as $row) {
            if ($row['source'] === 'recurring') {
                $period = substr($row['transaction_date'], 0, 7);
                if (isset($history[$period])) {
                    $history[$period]['expense'] = max(0, $history[$period]['expense'] - $row['total']);
                }
            }
        }
        $average = ['income' => 0.0, 'expense' => 0.0];
        $seasonal = [];
        foreach ($history as $monthData) {
            foreach (['income', 'expense'] as $kind) {
                $average[$kind] += $monthData[$kind];
                $seasonal[$monthData['month_number']][$kind][] = $monthData[$kind];
            }
        }
        $historyCount = max(1, count($history));
        $average = array_map(static fn(float $sum): float => $sum / $historyCount, $average);
        $start = new DateTimeImmutable('first day of next month');
        $lastMonth = new DateTimeImmutable(sprintf('%04d-12-01', (int)date('Y') + $forecastYears - 1));
        $monthCount = max(0, ((int)$lastMonth->format('Y') - (int)$start->format('Y')) * 12
            + (int)$lastMonth->format('n') - (int)$start->format('n') + 1);
        $fixedForecast = fixed_costs_by_month($db, $propertyFilter, $start->format('Y-m'), $lastMonth->format('Y-m'));
        $aiMonths = null;
        $aiSummary = null;
        if ($forecastMethod === 'ai' && $monthCount > 0) {
            $apiKey = getenv('GEMINI_API_KEY') ?: '';
            if ($apiKey === '') {
                respond(['error' => 'Für die KI-Prognose muss GEMINI_API_KEY auf dem Server gesetzt sein.'], 503);
            }
            $aiHistory = [];
            foreach ($history as $historyPeriod => $monthData) {
                $aiHistory[] = ['period' => $historyPeriod, 'income' => round($monthData['income'], 2), 'expense' => round($monthData['expense'], 2)];
            }
            $aiPeriods = [];
            for ($offset = 0; $offset < $monthCount; $offset++) {
                $aiPeriods[] = $start->modify("+{$offset} months")->format('Y-m');
            }
            $aiResult = ai_forecast_with_gemini($aiHistory, $aiPeriods, $apiKey, configured_gemini_model($db));
            if (isset($aiResult['error'])) {
                respond(['error' => $aiResult['error']], 502);
            }
            $aiMonths = $aiResult['months'];
            $aiSummary = $aiResult['summary'];
        }
        $forecast = [];
        for ($offset = 0; $offset < $monthCount; $offset++) {
            $monthDate = $start->modify("+{$offset} months");
            $monthNumber = (int)$monthDate->format('n');
            $period = $monthDate->format('Y-m');
            $recurringAmount = $fixedForecast[$period]['recurring'] ?? 0.0;
            $loanAmount = $fixedForecast[$period]['loans'] ?? 0.0;
            $point = ['period' => $period, 'income' => 0.0, 'expense' => 0.0, 'recurring_expenses' => round($recurringAmount, 2), 'loan_payments' => round($loanAmount, 2)];
            foreach (['income', 'expense'] as $kind) {
                if ($aiMonths !== null) {
                    $point[$kind] = $aiMonths[$period][$kind];
                    continue;
                }
                $values = $seasonal[$monthNumber][$kind] ?? [];
                $point[$kind] = round($forecastMethod === 'seasonal' && count($values) > 0 ? array_sum($values) / count($values) : $average[$kind], 2);
            }
            $point['expense'] = round($point['expense'] + $recurringAmount + $loanAmount, 2);
            $forecast[] = $point;
        }
        $annualForecast = [];
        $currentYear = (int)date('Y');
        for ($offset = 0; $offset < $forecastYears; $offset++) {
            $year = $currentYear + $offset;
            $annualForecast[$year] = ['year' => $year, 'income' => 0.0, 'expense' => 0.0];
        }
        $actualStart = sprintf('%04d-01-01', $currentYear);
        $actualEnd = (new DateTimeImmutable('last day of this month'))->format('Y-m-d');
        $actualQuery = $db->prepare("SELECT kind, SUM(amount) AS total FROM transactions WHERE property_id IN ({$propertyFilter}) AND transaction_date >= ? AND transaction_date <= ? GROUP BY kind");
        $actualQuery->execute([$actualStart, $actualEnd]);
        foreach ($actualQuery->fetchAll() as $row) {
            $annualForecast[$currentYear][$row['kind']] = (float)$row['total'];
        }
        $fixedToDate = fixed_costs_by_month(
            $db,
            $propertyFilter,
            sprintf('%04d-01', $currentYear),
            (new DateTimeImmutable('first day of this month'))->format('Y-m')
        );
        $annualForecast[$currentYear]['expense'] += array_sum(array_column($fixedToDate, 'recurring'))
            + array_sum(array_column($fixedToDate, 'loans'));
        foreach ($forecast as $point) {
            $year = (int)substr($point['period'], 0, 4);
            if (isset($annualForecast[$year])) {
                $annualForecast[$year]['income'] += $point['income'];
                $annualForecast[$year]['expense'] += $point['expense'];
            }
        }
        foreach ($annualForecast as &$yearly) {
            $yearly['income'] = round($yearly['income'], 2);
            $yearly['expense'] = round($yearly['expense'], 2);
            $yearly['profit'] = round($yearly['income'] - $yearly['expense'], 2);
        }
        unset($yearly);
        respond([
            'method' => $forecastMethod,
            'history_months' => count($history),
            'history_from' => $firstHistoryPeriod,
            'forecast_years' => $forecastYears,
            'forecast' => $forecast,
            'annual_forecast' => array_values($annualForecast),
            'ai_summary' => $aiSummary,
        ]);
    }
}
