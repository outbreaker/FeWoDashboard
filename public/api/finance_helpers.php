<?php
declare(strict_types=1);

function scheduled_month_date(string $startDate, int $offset): DateTimeImmutable
{
    $start = new DateTimeImmutable($startDate);
    $month = $start->modify('first day of this month')->modify("+{$offset} months");
    return $month->setDate((int)$month->format('Y'), (int)$month->format('n'), min((int)$start->format('j'), (int)$month->format('t')));
}

/** Adds monthly_payment, remaining_balance, interest_total and the amortization schedule to a loan row that already contains extra_payments. */
function build_loan_schedule(array $loan): array
{
    $balance = (float)$loan['principal'];
    $rate = (float)$loan['interest_rate'] / 100 / 12;
    $loan['fixed_payment'] = $loan['monthly_payment'] !== null;
    $monthlyPayment = $loan['monthly_payment'] !== null
        ? (float)$loan['monthly_payment']
        : (float)$loan['principal'] * ((float)$loan['interest_rate'] + (float)$loan['repayment_rate']) / 1200;
    $schedule = [];
    $extras = $loan['extra_payments'] ?? [];
    $startMonth = ($loan['start_date'] === null || $loan['start_date'] === '')
        ? null
        : substr((string)$loan['start_date'], 0, 7);
    foreach ($extras as $extraPayment) {
        if ($startMonth !== null && substr((string)$extraPayment['payment_date'], 0, 7) >= $startMonth) {
            continue;
        }
        $extraAmount = min($balance, max(0.0, (float)$extraPayment['amount']));
        if ($extraAmount <= 0) {
            continue;
        }
        $balance = max(0, $balance - $extraAmount);
        $schedule[] = [
            'date' => (string)$extraPayment['payment_date'],
            'payment' => round($extraAmount, 2),
            'interest' => 0.0,
            'principal' => round($extraAmount, 2),
            'extra_payment' => round($extraAmount, 2),
            'balance' => round($balance, 2),
        ];
    }
    if ($startMonth === null) {
        $loan['monthly_payment'] = round($monthlyPayment, 2);
        $loan['remaining_balance'] = round($balance, 2);
        $loan['interest_total'] = 0.0;
        $loan['schedule'] = $schedule;
        return $loan;
    }
    $scheduleTerm = (int)$loan['term_months'];
    if ($loan['monthly_payment'] !== null && $scheduleTerm < 1) {
        $scheduleTerm = 600;
    }
    for ($monthIndex = 0; $monthIndex < $scheduleTerm && $balance > 0.005; $monthIndex++) {
        $period = scheduled_month_date((string)$loan['start_date'], $monthIndex);
        if (!empty($loan['closed_on'])) {
            $closeMonth = substr((string)$loan['closed_on'], 0, 7);
            if ($period->format('Y-m') > $closeMonth) {
                break;
            }
            if ($period->format('Y-m') === $closeMonth && $period->format('Y-m-d') > $loan['closed_on']) {
                $period = new DateTimeImmutable((string)$loan['closed_on']);
            }
        }
        $interest = $balance * $rate;
        $scheduledPrincipal = min($balance, max(0, $monthlyPayment - $interest));
        $extraAmount = 0.0;
        foreach ($extras as $extraPayment) {
            if ((string)$extraPayment['payment_date'] >= $period->format('Y-m-01')
                && (string)$extraPayment['payment_date'] <= $period->modify('last day of this month')->format('Y-m-d')) {
                $extraAmount += (float)$extraPayment['amount'];
            }
        }
        $principalPayment = min($balance, $scheduledPrincipal + $extraAmount);
        $balance = max(0, $balance - $principalPayment);
        $schedule[] = [
            'date' => $period->format('Y-m-d'),
            'payment' => round($interest + $principalPayment, 2),
            'interest' => round($interest, 2),
            'principal' => round($principalPayment, 2),
            'extra_payment' => round(min($extraAmount, max(0, $principalPayment - $scheduledPrincipal)), 2),
            'balance' => round($balance, 2),
        ];
    }
    $loan['monthly_payment'] = round($monthlyPayment, 2);
    $loan['remaining_balance'] = round($balance, 2);
    $loan['interest_total'] = round(array_sum(array_column($schedule, 'interest')), 2);
    $loan['schedule'] = $schedule;
    return $loan;
}

function loan_input_values(array $input, ?array &$errors = null): ?array
{
    $errors = [];
    $bank = trim((string)($input['bank'] ?? ''));
    $principal = filter_var($input['principal'] ?? null, FILTER_VALIDATE_FLOAT);
    $interest = filter_var($input['interest_rate'] ?? null, FILTER_VALIDATE_FLOAT);
    $fixedPaymentMode = array_key_exists('monthly_payment', $input);
    $monthlyPayment = $fixedPaymentMode ? filter_var($input['monthly_payment'], FILTER_VALIDATE_FLOAT) : null;
    $repayment = $fixedPaymentMode ? null : filter_var($input['repayment_rate'] ?? null, FILTER_VALIDATE_FLOAT);
    $term = filter_var($input['term_months'] ?? null, FILTER_VALIDATE_INT);
    $startDate = $input['start_date'] ?? null;
    if ($startDate === '') {
        $startDate = null;
    }
    if ($bank === '' || mb_strlen($bank) > 160) {
        $errors['bank'] = 'Bitte eine Bank mit höchstens 160 Zeichen eingeben.';
    }
    if ($principal === false || $principal <= 0) {
        $errors['principal'] = 'Der Kreditbetrag muss größer als 0 sein.';
    }
    if ($interest === false || $interest < 0 || $interest > 100) {
        $errors['interest_rate'] = 'Der Zinssatz muss zwischen 0 und 100 % liegen.';
    }
    if (!$fixedPaymentMode) {
        if ($repayment === false || $repayment <= 0 || $repayment > 100) {
            $errors['repayment_rate'] = 'Der Tilgungssatz muss größer als 0 und höchstens 100 % sein.';
        }
    } elseif ($monthlyPayment === false || $monthlyPayment <= 0) {
        $errors['monthly_payment'] = 'Die monatliche Rate muss größer als 0 sein.';
    }
    if ($term === false || $term < 1 || $term > 600) {
        $errors['term_months'] = 'Die Laufzeit muss zwischen 1 und 600 Monaten liegen.';
    }
    if ($startDate !== null && !valid_date($startDate)) {
        $errors['start_date'] = 'Bitte ein gültiges Datum eingeben.';
    }
    if ($errors !== []) {
        return null;
    }
    if ($fixedPaymentMode) {
        $balance = (float)$principal;
        $monthlyInterestRate = (float)$interest / 1200;
        if ($monthlyPayment <= $balance * $monthlyInterestRate) {
            $errors['monthly_payment'] = 'Die monatliche Rate muss höher als der monatliche Zinsanteil sein.';
            return null;
        }
        $repayment = 0;
    }
    return [
        'bank' => $bank,
        'principal' => $principal,
        'interest_rate' => $interest,
        'repayment_rate' => $repayment,
        'term_months' => $term,
        'monthly_payment' => $monthlyPayment,
        'start_date' => $startDate,
    ];
}

/**
 * Planned fixed costs per month (Y-m) from recurring expenses and loan installments.
 *
 * @return array<string, array{recurring: float, loans: float}>
 */
function fixed_costs_by_month(PDO $db, string $propertyFilter, string $fromMonth, string $toMonth): array
{
    $months = [];
    for ($month = new DateTimeImmutable($fromMonth . '-01'); $month->format('Y-m') <= $toMonth; $month = $month->modify('+1 month')) {
        $months[$month->format('Y-m')] = ['recurring' => 0.0, 'loans' => 0.0];
    }
    if ($months === []) {
        return [];
    }
    $to = (new DateTimeImmutable($toMonth . '-01'))->modify('last day of this month')->format('Y-m-d');
    foreach (fixed_expense_rows($db, $propertyFilter, $fromMonth . '-01', $to) as $row) {
        $months[substr($row['transaction_date'], 0, 7)][$row['source']] += $row['total'];
    }
    return $months;
}

function scheduled_weekday_date(string $startDate, int $weekday): DateTimeImmutable
{
    $start = new DateTimeImmutable($startDate);
    $daysUntilWeekday = ($weekday - (int)$start->format('N') + 7) % 7;
    return $start->modify("+{$daysUntilWeekday} days");
}

/** Planned costs are reporting entries only; they do not create paid transactions. */
function fixed_expense_rows(PDO $db, string $propertyFilter, string $from, string $to): array
{
    $rows = [];
    $recurringRows = $db->query("SELECT interval_months, interval_type, weekday, amount, start_date, end_date FROM recurring_expenses WHERE active = 1 AND property_id IN ({$propertyFilter})")->fetchAll();
    foreach ($recurringRows as $recurring) {
        $end = min($to, $recurring['end_date'] ?: $to);
        if ($recurring['interval_type'] === 'weekly') {
            $date = scheduled_weekday_date((string)$recurring['start_date'], (int)$recurring['weekday']);
            if ($date->format('Y-m-d') < $from) {
                $daysElapsed = (int)$date->diff(new DateTimeImmutable($from))->format('%a');
                $date = $date->modify('+' . (int)(ceil($daysElapsed / 7) * 7) . ' days');
            }
            for (; $date->format('Y-m-d') <= $end; $date = $date->modify('+7 days')) {
                $rows[] = ['transaction_date' => $date->format('Y-m-d'), 'kind' => 'expense', 'total' => (float)$recurring['amount'], 'source' => 'recurring'];
            }
            continue;
        }
        $start = new DateTimeImmutable((string)$recurring['start_date']);
        $first = new DateTimeImmutable($from);
        $elapsed = ((int)$first->format('Y') - (int)$start->format('Y')) * 12 + (int)$first->format('n') - (int)$start->format('n');
        $interval = (int)$recurring['interval_months'];
        $offset = max(0, intdiv($elapsed, $interval) * $interval);
        for (; ; $offset += $interval) {
            $date = scheduled_month_date((string)$recurring['start_date'], $offset)->format('Y-m-d');
            if ($date > $end) {
                break;
            }
            if ($date >= $from) {
                $rows[] = ['transaction_date' => $date, 'kind' => 'expense', 'total' => (float)$recurring['amount'], 'source' => 'recurring'];
            }
        }
    }
    $loans = $db->query("SELECT id, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date, closed_on FROM loans WHERE property_id IN ({$propertyFilter})")->fetchAll();
    $extra = $db->prepare('SELECT id, payment_date, amount FROM loan_extra_payments WHERE loan_id = ? ORDER BY payment_date');
    foreach ($loans as $loan) {
        $extra->execute([(int)$loan['id']]);
        $loan['extra_payments'] = $extra->fetchAll();
        $consumedExtras = [];
        foreach (build_loan_schedule($loan)['schedule'] as $row) {
            if ($row['date'] >= $from && $row['date'] <= $to) {
                $rows[] = ['transaction_date' => $row['date'], 'kind' => 'expense', 'total' => round($row['payment'] - $row['extra_payment'], 2), 'source' => 'loans'];
            }
            $extraRemaining = $row['extra_payment'];
            foreach ($loan['extra_payments'] as $payment) {
                $paymentKey = (string)($payment['id'] ?? $payment['payment_date'] . ':' . $payment['amount']);
                $alreadyConsumed = $consumedExtras[$paymentKey] ?? 0.0;
                if (substr((string)$payment['payment_date'], 0, 7) !== substr($row['date'], 0, 7)
                    || $alreadyConsumed >= (float)$payment['amount']) {
                    continue;
                }
                $amount = min($extraRemaining, (float)$payment['amount'] - $alreadyConsumed);
                $extraRemaining -= $amount;
                $consumedExtras[$paymentKey] = $alreadyConsumed + $amount;
                if ($amount > 0 && $payment['payment_date'] >= $from && $payment['payment_date'] <= $to) {
                    $rows[] = ['transaction_date' => $payment['payment_date'], 'kind' => 'expense', 'total' => $amount, 'source' => 'loans'];
                }
            }
        }
    }
    return $rows;
}

/**
 * Asks Gemini for monthly baseline income and variable expenses (without fixed costs).
 *
 * @param list<array{period: string, income: float, expense: float}> $history
 * @param list<string> $periods
 * @return array{months: array<string, array{income: float, expense: float}>, summary: string}|array{error: string}
 */
function ai_forecast_with_gemini(array $history, array $periods, string $apiKey, string $model): array
{
    if (!function_exists('curl_init')) {
        return ['error' => 'PHP-cURL ist auf dem Server nicht verfügbar.'];
    }
    $model = preg_replace('/[^a-z0-9.\-]/i', '', $model) ?: 'gemini-3.8-flash';
    $prompt = "Du bist Finanzanalyst für Ferienwohnungs-Vermietung. Hier sind die monatlichen Einnahmen und variablen Ausgaben (ohne Kreditraten und regelmäßige Fixkosten) der letzten Monate in Euro als JSON:\n"
        . json_encode($history) . "\nErstelle eine Prognose für genau diese Monate: " . implode(', ', $periods)
        . ". Berücksichtige Saisonalität, Trend und Ausreißer. Gib je Monat income und expense (variable Ausgaben, ohne Fixkosten, nie negativ) sowie eine kurze deutsche Zusammenfassung (max. 400 Zeichen) mit Annahmen zurück.";
    $payload = [
        'contents' => [['parts' => [['text' => $prompt]]]],
        'generationConfig' => [
            'temperature' => 0.2,
            'responseMimeType' => 'application/json',
            'responseSchema' => [
                'type' => 'OBJECT',
                'properties' => [
                    'summary' => ['type' => 'STRING'],
                    'months' => ['type' => 'ARRAY', 'items' => [
                        'type' => 'OBJECT',
                        'properties' => ['period' => ['type' => 'STRING'], 'income' => ['type' => 'NUMBER'], 'expense' => ['type' => 'NUMBER']],
                        'required' => ['period', 'income', 'expense'],
                    ]],
                ],
                'required' => ['summary', 'months'],
            ],
        ],
    ];
    @set_time_limit(90);
    $response = false;
    $status = 0;
    $curlError = '';
    foreach ([['thinkingLevel' => 'minimal'], null] as $thinking) {
        $attempt = $payload;
        if ($thinking !== null) {
            $attempt['generationConfig']['thinkingConfig'] = $thinking;
        }
        $curl = curl_init('https://generativelanguage.googleapis.com/v1beta/models/' . $model . ':generateContent');
        curl_setopt_array($curl, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($attempt),
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'x-goog-api-key: ' . $apiKey],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_TIMEOUT => 60,
        ]);
        $response = curl_exec($curl);
        $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        $curlError = curl_error($curl);
        curl_close($curl);
        if ($status !== 400 || $thinking === null) {
            break;
        }
    }
    if (!is_string($response) || $status !== 200) {
        $detail = is_string($response) ? (string)(json_decode($response, true)['error']['message'] ?? '') : $curlError;
        return ['error' => 'KI-Prognose fehlgeschlagen (HTTP ' . $status . ')' . ($detail !== '' ? ': ' . mb_substr($detail, 0, 200) : '') . '.'];
    }
    $text = json_decode($response, true)['candidates'][0]['content']['parts'][0]['text'] ?? null;
    $data = is_string($text) ? json_decode($text, true) : null;
    if (!is_array($data) || !is_array($data['months'] ?? null)) {
        return ['error' => 'Die KI lieferte keine auswertbare Prognose.'];
    }
    $months = [];
    foreach ($data['months'] as $row) {
        if (is_array($row) && is_string($row['period'] ?? null) && in_array($row['period'], $periods, true)
            && is_numeric($row['income'] ?? null) && is_numeric($row['expense'] ?? null)) {
            $months[$row['period']] = [
                'income' => round(min(max(0.0, (float)$row['income']), 10000000.0), 2),
                'expense' => round(min(max(0.0, (float)$row['expense']), 10000000.0), 2),
            ];
        }
    }
    if (count($months) !== count($periods)) {
        return ['error' => 'Die KI-Prognose war unvollständig. Bitte erneut versuchen.'];
    }
    return ['months' => $months, 'summary' => mb_substr(trim((string)($data['summary'] ?? '')), 0, 500)];
}
