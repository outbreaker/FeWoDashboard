<?php
declare(strict_types=1);

function tax_entry_group(string $kind, string $category): string
{
    if ($kind === 'income') {
        return match ($category) {
            'Mieteinnahmen', 'Miete', 'Rent' => 'Mieteinnahmen',
            'Reinigungspauschale', 'Reinigungspauschalen', 'Endreinigung', 'Reinigung' => 'Reinigungspauschalen',
            'Airbnb', 'Booking.com', 'Direktbuchung' => 'Unaufgeteilte Buchungseinnahmen',
            default => 'Sonstige Einnahmen',
        };
    }
    return match ($category) {
        'Strom', 'Wasser', 'Internet', 'Telefon', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reinigung', 'Heizung', 'Müll', 'Betriebskosten' => 'Betriebskosten',
        'Zinsen', 'Kreditzinsen' => 'Finanzierungskosten (Zinsen)',
        'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Instandhaltung' => 'Instandhaltung/Anschaffungen',
        'Marketing', 'Provisionen', 'Provision', 'Vertrieb', 'Plattformgebühren' => 'Vertrieb/Provisionen',
        'Kreditrate', 'Tilgung' => 'Tilgung/unaufgeteilte Kreditraten',
        default => 'Sonstige Ausgaben',
    };
}

function tax_occupancy(PDO $db, string $filter, int $year): array
{
    $start = sprintf('%04d-01-01', $year);
    $end = sprintf('%04d-01-01', $year + 1);
    $properties = $db->query("SELECT id, name FROM properties WHERE id IN ($filter) ORDER BY name")->fetchAll();
    $bookings = $db->prepare("SELECT property_id, arrival AS start_date, departure AS end_date FROM bookings WHERE property_id IN ($filter) AND status = 'active' AND arrival < ? AND departure > ?");
    $bookings->execute([$end, $start]);
    $blocks = $db->prepare("SELECT property_id, start_date, end_date, usage_type FROM calendar_blocks WHERE property_id IN ($filter) AND start_date < ? AND end_date > ?");
    $blocks->execute([$end, $start]);
    $days = [];
    foreach ([...array_map(static fn(array $r): array => [...$r, 'usage_type' => 'rented'], $bookings->fetchAll()), ...$blocks->fetchAll()] as $period) {
        $first = new DateTimeImmutable(max($start, $period['start_date']));
        $last = min($end, $period['end_date']);
        for ($day = $first; $day->format('Y-m-d') < $last; $day = $day->modify('+1 day')) {
            $key = $day->format('Y-m-d');
            $type = $period['usage_type'] === 'own_use' ? 'own_use' : ($period['usage_type'] === 'rented' ? 'rented' : 'unavailable');
            $days[$period['property_id']][$key][$type] = ($days[$period['property_id']][$key][$type] ?? 0) + 1;
        }
    }
    $fields = ['rented_days', 'vacant_days', 'own_use_days', 'unavailable_days', 'conflict_days', 'calendar_days'];
    $monthly = [];
    $perProperty = [];
    foreach ($properties as $property) {
        $rows = [];
        for ($month = 1; $month <= 12; $month++) {
            $period = sprintf('%04d-%02d', $year, $month);
            $row = ['month' => $period, ...array_fill_keys($fields, 0)];
            $first = new DateTimeImmutable($period . '-01');
            for ($day = $first; $day < $first->modify('+1 month'); $day = $day->modify('+1 day')) {
                $types = $days[$property['id']][$day->format('Y-m-d')] ?? [];
                $row['calendar_days']++;
                $row['conflict_days'] += array_sum($types) > 1 ? 1 : 0;
                $key = isset($types['rented']) ? 'rented_days' : (isset($types['own_use']) ? 'own_use_days' : (isset($types['unavailable']) ? 'unavailable_days' : 'vacant_days'));
                $row[$key]++;
            }
            $rows[] = $row;
            if (!isset($monthly[$month - 1])) $monthly[$month - 1] = ['month' => $period, ...array_fill_keys($fields, 0)];
            foreach ($fields as $field) $monthly[$month - 1][$field] += $row[$field];
        }
        $totals = [];
        foreach ($fields as $field) $totals[$field] = array_sum(array_column($rows, $field));
        $perProperty[] = ['property_id' => (int)$property['id'], 'property_name' => $property['name'], 'monthly' => $rows, 'annual' => $totals];
    }
    if (!$properties) {
        for ($month = 1; $month <= 12; $month++) $monthly[] = ['month' => sprintf('%04d-%02d', $year, $month), ...array_fill_keys($fields, 0)];
    }
    $annual = [];
    foreach ($fields as $field) $annual[$field] = array_sum(array_column($monthly, $field));
    return ['monthly' => array_values($monthly), 'annual' => $annual, 'properties' => $perProperty];
}

/** The property filter must contain only IDs authorized by the API route. */
function build_tax_report(PDO $db, string $propertyFilter, int $year): array
{
    $start = sprintf('%04d-01-01', $year);
    $end = sprintf('%04d-01-01', $year + 1);
    $statement = $db->prepare("SELECT t.id AS transaction_id, d.id AS document_id, t.property_id, p.name AS property_name, t.transaction_date AS date, t.kind, t.category, t.amount, t.description FROM transactions t JOIN properties p ON p.id = t.property_id LEFT JOIN document_transactions dt ON dt.transaction_id = t.id LEFT JOIN documents d ON d.id = dt.document_id AND d.property_id = t.property_id WHERE t.property_id IN ({$propertyFilter}) AND t.transaction_date >= ? AND t.transaction_date < ? ORDER BY t.transaction_date, t.id");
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
        $entry['transaction_id'] = isset($entry['transaction_id']) ? (int)$entry['transaction_id'] : null;
        $entry['document_id'] = isset($entry['document_id']) ? (int)$entry['document_id'] : null;
        $entry['amount'] = round((float)$entry['amount'], 2);
        $entry['property_id'] = (int)$entry['property_id'];
        $entry['group'] = tax_entry_group($entry['kind'], $entry['category']);
        $entry['deductible'] = $entry['kind'] === 'expense' && !in_array($entry['category'], ['Kreditrate', 'Tilgung', 'Anschaffungen'], true);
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
    $groups = [];
    foreach ([
        'income' => ['Mieteinnahmen', 'Reinigungspauschalen', 'Unaufgeteilte Buchungseinnahmen', 'Sonstige Einnahmen'],
        'expense' => ['Betriebskosten', 'Finanzierungskosten (Zinsen)', 'Instandhaltung/Anschaffungen', 'Vertrieb/Provisionen', 'Tilgung/unaufgeteilte Kreditraten', 'Sonstige Ausgaben'],
    ] as $kind => $names) {
        foreach ($names as $name) {
            $values = array_fill(0, 12, 0);
            foreach ($categories as $category) {
                if ($category['kind'] === $kind && tax_entry_group($kind, $category['category']) === $name) {
                    foreach ($category['months'] as $index => $value) $values[$index] += (int)round($value * 100);
                }
            }
            $groups[] = ['kind' => $kind, 'group' => $name, 'months' => array_map(static fn(int $v): float => $v / 100, $values), 'total' => array_sum($values) / 100];
        }
    }
    $properties = $db->query("SELECT id, name, address, description, purchase_price, building_price, inventory_price, purchase_date, afa_start_date, living_area, building_share, land_share, depreciation_rate FROM properties WHERE id IN ({$propertyFilter}) ORDER BY name")->fetchAll();
    $bookingsQuery = $db->prepare("SELECT b.property_id, p.name AS property_name, b.booking_number, b.platform, b.arrival, b.departure, b.amount, b.fees, b.payout
        FROM bookings b JOIN properties p ON p.id = b.property_id
        WHERE b.property_id IN ({$propertyFilter}) AND b.status = 'active' AND b.arrival < ? AND b.departure > ?
        ORDER BY b.arrival, b.id");
    $bookingsQuery->execute([$end, $start]);
    $bookings = array_map(static fn(array $booking): array => [
        ...$booking, 'property_id' => (int)$booking['property_id'], 'amount' => (float)$booking['amount'],
        'fees' => (float)$booking['fees'], 'payout' => (float)$booking['payout'],
    ], $bookingsQuery->fetchAll());
    $afa = [];
    foreach ($properties as $property) {
        $depreciation = calculate_afa($property, $year);
        $rawAfaStartDate = $property['afa_start_date'] ?? null;
        $afaStartDate = is_string($rawAfaStartDate) && valid_date($rawAfaStartDate) ? $rawAfaStartDate : null;
        $firstMonth = $afaStartDate !== null && substr($afaStartDate, 0, 4) === (string)$year ? (int)substr($afaStartDate, 5, 2) : 1;
        $count = 13 - $firstMonth;
        $cents = (int)round($depreciation['year_afa'] * 100);
        $monthly = array_fill(0, 12, 0.0);
        for ($month = $firstMonth - 1; $month < 12; $month++) {
            // Distribute rounding cents so the monthly values equal the annual AfA exactly.
            $value = intdiv($cents, $count) + ($month - $firstMonth + 1 < $cents % $count ? 1 : 0);
            $months[$month]['afa'] += $value;
            $monthly[$month] = $value / 100;
        }
        $afa[] = ['property_id' => (int)$property['id'], 'property_name' => $property['name'], 'afa_start_date' => $afaStartDate, ...$depreciation, 'months' => $monthly];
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
    $tripsQuery = $db->prepare("SELECT t.id, t.property_id, p.name AS property_name, t.trip_date AS date, r.return_date, t.purpose, t.outbound_km, t.return_km, t.distance_source, t.route_provider, t.distance_note
        FROM property_trips t JOIN properties p ON p.id = t.property_id LEFT JOIN property_trip_returns r ON r.trip_id = t.id
        WHERE t.property_id IN ($propertyFilter)
        AND ((t.trip_date >= ? AND t.trip_date < ?) OR (r.return_date >= ? AND r.return_date < ?))
        ORDER BY t.trip_date, t.id");
    $tripsQuery->execute([$start, $end, $start, $end]);
    $trips = $tripsQuery->fetchAll();
    $tripEvidenceQuery = $db->prepare("SELECT e.id, e.trip_id, e.document_id, d.original_name AS document_name, e.evidence_type, e.evidence_date, e.description, e.amount, t.trip_date AS trip_date, r.return_date, t.purpose, p.name AS property_name
        FROM property_trip_evidence e
        JOIN property_trips t ON t.id = e.trip_id
        JOIN properties p ON p.id = t.property_id
        LEFT JOIN documents d ON d.id = e.document_id
        LEFT JOIN property_trip_returns r ON r.trip_id = t.id
        WHERE t.property_id IN ($propertyFilter)
        AND ((t.trip_date >= ? AND t.trip_date < ?) OR (r.return_date >= ? AND r.return_date < ?))
        ORDER BY t.trip_date, e.evidence_date, e.id");
    $tripEvidenceQuery->execute([$start, $end, $start, $end]);
    $tripEvidence = $tripEvidenceQuery->fetchAll();
    $evidenceByTrip = [];
    foreach ($tripEvidence as &$evidence) {
        $evidence['id'] = (int)$evidence['id'];
        $evidence['trip_id'] = (int)$evidence['trip_id'];
        $evidence['document_id'] = $evidence['document_id'] === null ? null : (int)$evidence['document_id'];
        $evidence['amount'] = $evidence['amount'] === null ? null : round((float)$evidence['amount'], 2);
        $evidenceByTrip[$evidence['trip_id']][] = $evidence;
    }
    unset($evidence);
    $tripMonthly = [];
    for ($month = 1; $month <= 12; $month++) $tripMonthly[] = ['month' => sprintf('%04d-%02d', $year, $month), 'count' => 0, 'km' => 0];
    foreach ($trips as &$trip) {
        $trip['id'] = (int)$trip['id'];
        $trip['property_id'] = (int)$trip['property_id'];
        $trip['outbound_km'] = (float)$trip['outbound_km'];
        $trip['return_km'] = (float)$trip['return_km'];
        $trip['km'] = round($trip['outbound_km'] + $trip['return_km'], 2);
        $trip['evidence'] = $evidenceByTrip[$trip['id']] ?? [];
        $outboundInYear = $trip['date'] >= $start && $trip['date'] < $end;
        $returnInYear = $trip['return_date'] !== null && $trip['return_date'] >= $start && $trip['return_date'] < $end;
        $trip['reported_outbound_km'] = $outboundInYear ? $trip['outbound_km'] : 0;
        $trip['reported_return_km'] = $returnInYear ? $trip['return_km'] : 0;
        $trip['reported_km'] = round($trip['reported_outbound_km'] + $trip['reported_return_km'], 2);
        $index = (int)substr($outboundInYear ? $trip['date'] : (string)$trip['return_date'], 5, 2) - 1;
        $tripMonthly[$index]['count']++;
        if ($outboundInYear) {
            $outboundMonth = (int)substr($trip['date'], 5, 2) - 1;
            $tripMonthly[$outboundMonth]['km'] += (int)round($trip['outbound_km'] * 100);
        }
        if ($returnInYear) {
            $returnMonth = (int)substr((string)$trip['return_date'], 5, 2) - 1;
            $tripMonthly[$returnMonth]['km'] += (int)round($trip['return_km'] * 100);
        }
    }
    unset($trip);
    foreach ($tripMonthly as &$month) $month['km'] /= 100;
    unset($month);
    return [
        'year' => $year, 'properties' => array_map(static fn(array $p): array => [
            'id' => (int)$p['id'], 'name' => $p['name'], 'address' => $p['address'], 'description' => $p['description'],
            'purchase_price' => (float)$p['purchase_price'], 'building_price' => $p['building_price'] === null
                ? (float)$p['purchase_price'] * (float)$p['building_share'] / 100 : (float)$p['building_price'],
            'inventory_price' => (float)$p['inventory_price'], 'purchase_date' => $p['purchase_date'], 'afa_start_date' => is_string($p['afa_start_date'] ?? null) && valid_date($p['afa_start_date']) ? $p['afa_start_date'] : null,
            'living_area' => $p['living_area'] === null ? null : (float)$p['living_area'],
            'building_share' => (float)$p['building_share'], 'land_share' => (float)$p['land_share'],
            'depreciation_rate' => (float)$p['depreciation_rate'],
        ], $properties),
        'categories' => $categories, 'entries' => $entries, 'bookings' => $bookings, 'monthly' => $monthly, ...$totals,
        'afa' => $afa, 'afa_total' => $totals['afa'],
        'interest_expenses' => round(array_sum(array_column(array_filter($groups, static fn(array $r): bool => $r['group'] === 'Finanzierungskosten (Zinsen)'), 'total')), 2),
        'taxable_result_before_afa' => round($totals['income'] - $totals['deductible_expenses'], 2),
        'property_tax_payments' => $taxTotals->fetchAll(),
        'loan_entries' => $loanEntries, 'loan_monthly' => $loanMonthly,
        'groups' => $groups, 'occupancy' => tax_occupancy($db, $propertyFilter, $year),
        'trips' => ['entries' => $trips, 'evidence' => $tripEvidence, 'monthly' => $tripMonthly, 'annual' => ['count' => count($trips), 'km' => round(array_sum(array_column($tripMonthly, 'km')), 2)]],
    ];
}
