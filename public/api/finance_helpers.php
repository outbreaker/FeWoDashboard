<?php
declare(strict_types=1);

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
    $extras = $loan['extra_payments'];
    $scheduleTerm = $loan['monthly_payment'] !== null ? 600 : (int)$loan['term_months'];
    for ($monthIndex = 0; $monthIndex < $scheduleTerm && $balance > 0.005; $monthIndex++) {
        $period = (new DateTimeImmutable((string)$loan['start_date']))->modify('+' . $monthIndex . ' months');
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
    $recurringRows = $db->query("SELECT interval_months, amount, start_date, end_date FROM recurring_expenses WHERE active = 1 AND property_id IN ({$propertyFilter})")->fetchAll();
    foreach ($months as $period => $_) {
        $monthDate = new DateTimeImmutable($period . '-01');
        foreach ($recurringRows as $recurring) {
            $recurringStart = new DateTimeImmutable(substr((string)$recurring['start_date'], 0, 7) . '-01');
            $elapsed = ((int)$monthDate->format('Y') - (int)$recurringStart->format('Y')) * 12
                + (int)$monthDate->format('n') - (int)$recurringStart->format('n');
            $endMonth = $recurring['end_date'] ? substr((string)$recurring['end_date'], 0, 7) : null;
            if ($elapsed >= 0 && $elapsed % (int)$recurring['interval_months'] === 0 && ($endMonth === null || $period <= $endMonth)) {
                $months[$period]['recurring'] += (float)$recurring['amount'];
            }
        }
    }
    $loans = $db->query("SELECT id, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date FROM loans WHERE property_id IN ({$propertyFilter})")->fetchAll();
    $extra = $db->prepare('SELECT id, payment_date, amount FROM loan_extra_payments WHERE loan_id = ? ORDER BY payment_date');
    foreach ($loans as $loan) {
        $extra->execute([(int)$loan['id']]);
        $loan['extra_payments'] = $extra->fetchAll();
        foreach (build_loan_schedule($loan)['schedule'] as $row) {
            $period = substr($row['date'], 0, 7);
            if (isset($months[$period])) {
                $months[$period]['loans'] += $row['payment'];
            }
        }
    }
    return $months;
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
