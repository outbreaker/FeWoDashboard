<?php
declare(strict_types=1);

/** The property filter must contain only IDs authorized by the API route. */
function build_tax_report(PDO $db, string $propertyFilter, int $year): array
{
    $start = sprintf('%04d-01-01', $year);
    $end = sprintf('%04d-01-01', $year + 1);
    $statement = $db->prepare("SELECT t.property_id, p.name AS property_name, t.transaction_date AS date, t.kind, t.category, t.amount, t.description FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.property_id IN ({$propertyFilter}) AND t.transaction_date >= ? AND t.transaction_date < ? ORDER BY t.transaction_date, t.id");
    $statement->execute([$start, $end]);
    $entries = $statement->fetchAll();
    $taxPayments = $db->prepare("SELECT tp.property_id, p.name AS property_name, tp.payment_date AS date, tp.amount, tp.description FROM property_tax_payments tp JOIN properties p ON p.id = tp.property_id WHERE tp.property_id IN ({$propertyFilter}) AND tp.payment_date >= ? AND tp.payment_date < ? ORDER BY tp.payment_date, tp.id");
    $taxPayments->execute([$start, $end]);
    $duplicate = $db->prepare("SELECT id FROM transactions WHERE property_id = ? AND kind = 'expense' AND category = 'Grundsteuer' AND transaction_date = ? AND amount = ? LIMIT 1");
    foreach ($taxPayments->fetchAll() as $payment) {
        // Preserve the existing exact-match rule for separately recorded tax payments.
        $duplicate->execute([$payment['property_id'], $payment['date'], $payment['amount']]);
        if (!$duplicate->fetchColumn()) {
            $entries[] = [...$payment, 'kind' => 'expense', 'category' => 'Grundsteuer'];
        }
    }
    $months = array_fill(0, 12, ['income' => 0, 'expenses' => 0, 'deductible_expenses' => 0, 'afa' => 0]);
    $categoryMonths = [];
    foreach ($entries as &$entry) {
        $entry['amount'] = round((float)$entry['amount'], 2);
        $entry['property_id'] = (int)$entry['property_id'];
        $entry['deductible'] = $entry['kind'] === 'expense' && !in_array($entry['category'], ['Kreditrate', 'Tilgung'], true);
        $cents = (int)round($entry['amount'] * 100);
        $month = (int)substr($entry['date'], 5, 2) - 1;
        $months[$month][$entry['kind'] === 'income' ? 'income' : 'expenses'] += $cents;
        if ($entry['deductible']) {
            $months[$month]['deductible_expenses'] += $cents;
        }
        $key = $entry['kind'] . ':' . $entry['category'];
        if (!isset($categoryMonths[$key])) {
            $categoryMonths[$key] = ['kind' => $entry['kind'], 'category' => $entry['category'], 'months' => array_fill(0, 12, 0)];
        }
        $categoryMonths[$key]['months'][$month] += $cents;
    }
    unset($entry);
    usort($entries, static fn(array $a, array $b): int => [$a['date'], $a['property_id']] <=> [$b['date'], $b['property_id']]);
    ksort($categoryMonths);
    $categories = [];
    foreach ($categoryMonths as $row) {
        $categories[] = [...$row, 'months' => array_map(static fn(int $value): float => $value / 100, $row['months']), 'total' => array_sum($row['months']) / 100];
    }
    $properties = $db->query("SELECT id, name, purchase_price, inventory_price, purchase_date, building_share, depreciation_rate FROM properties WHERE id IN ({$propertyFilter}) ORDER BY name")->fetchAll();
    $afa = [];
    foreach ($properties as $property) {
        if (!$property['purchase_date'] || substr($property['purchase_date'], 0, 4) > (string)$year) {
            continue;
        }
        $depreciation = calculate_afa($property, $year);
        $firstMonth = substr($property['purchase_date'], 0, 4) === (string)$year ? (int)substr($property['purchase_date'], 5, 2) : 1;
        $count = 13 - $firstMonth;
        $cents = (int)round($depreciation['year_afa'] * 100);
        $monthly = array_fill(0, 12, 0.0);
        for ($month = $firstMonth - 1; $month < 12; $month++) {
            // Distribute rounding cents so the monthly values equal the annual AfA exactly.
            $value = intdiv($cents, $count) + ($month - $firstMonth + 1 < $cents % $count ? 1 : 0);
            $months[$month]['afa'] += $value;
            $monthly[$month] = $value / 100;
        }
        $afa[] = ['property_id' => (int)$property['id'], 'property_name' => $property['name'], ...$depreciation, 'months' => $monthly];
    }
    $monthly = [];
    foreach ($months as $index => $values) {
        $monthly[] = [
            'month' => sprintf('%04d-%02d', $year, $index + 1),
            ...array_map(static fn(int $value): float => $value / 100, $values),
            'cash_result' => ($values['income'] - $values['expenses']) / 100,
            'taxable_result_after_afa' => ($values['income'] - $values['deductible_expenses'] - $values['afa']) / 100,
        ];
    }
    $totals = [];
    foreach (['income', 'expenses', 'deductible_expenses', 'afa', 'cash_result', 'taxable_result_after_afa'] as $key) {
        $totals[$key] = round(array_sum(array_column($monthly, $key)), 2);
    }
    $loans = $db->query("SELECT l.*, p.name AS property_name FROM loans l JOIN properties p ON p.id = l.property_id WHERE l.property_id IN ({$propertyFilter}) ORDER BY l.id")->fetchAll();
    $extra = $db->prepare('SELECT payment_date, amount FROM loan_extra_payments WHERE loan_id = ? ORDER BY payment_date');
    $loanEntries = [];
    foreach ($loans as $loan) {
        $extra->execute([$loan['id']]);
        $loan['extra_payments'] = $extra->fetchAll();
        foreach (build_loan_schedule($loan)['schedule'] as $row) {
            if ($row['date'] >= $start && $row['date'] < $end) {
                $loanEntries[] = ['loan_id' => (int)$loan['id'], 'property_name' => $loan['property_name'], 'bank' => $loan['bank'], ...$row];
            }
        }
    }
    $loanMonthly = [];
    for ($index = 0; $index < 12; $index++) {
        $period = sprintf('%04d-%02d', $year, $index + 1);
        $rows = array_filter($loanEntries, static fn(array $row): bool => substr($row['date'], 0, 7) === $period);
        $summary = ['month' => $period];
        foreach (['payment', 'interest', 'principal', 'extra_payment'] as $key) {
            $summary[$key] = round(array_sum(array_column($rows, $key)), 2);
        }
        $loanMonthly[] = $summary;
    }
    $taxTotals = $db->prepare("SELECT property_id, SUM(amount) AS total FROM property_tax_payments WHERE property_id IN ({$propertyFilter}) AND payment_date >= ? AND payment_date < ? GROUP BY property_id");
    $taxTotals->execute([$start, $end]);
    return [
        'year' => $year, 'properties' => array_map(static fn(array $p): array => ['id' => (int)$p['id'], 'name' => $p['name']], $properties),
        'categories' => $categories, 'entries' => $entries, 'monthly' => $monthly, ...$totals,
        'afa' => $afa, 'afa_total' => $totals['afa'],
        'interest_expenses' => round(array_sum(array_column(array_filter($categories, static fn(array $r): bool => $r['kind'] === 'expense' && $r['category'] === 'Zinsen'), 'total')), 2),
        'taxable_result_before_afa' => round($totals['income'] - $totals['deductible_expenses'], 2),
        'property_tax_payments' => $taxTotals->fetchAll(),
        'loan_entries' => $loanEntries, 'loan_monthly' => $loanMonthly,
    ];
}
