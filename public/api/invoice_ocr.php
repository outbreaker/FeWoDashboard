<?php
declare(strict_types=1);

/** Parses a German/English formatted number such as "1.234,56" or "1,234.56". */
function parse_invoice_amount(string $raw): ?float
{
    $raw = preg_replace('/[^\d.,]/', '', $raw) ?? '';
    if ($raw === '' || preg_match('/\d/', $raw) !== 1) {
        return null;
    }
    $lastComma = strrpos($raw, ',');
    $lastDot = strrpos($raw, '.');
    if ($lastComma !== false && $lastDot !== false) {
        $decimal = $lastComma > $lastDot ? ',' : '.';
    } elseif ($lastComma !== false || $lastDot !== false) {
        $separator = $lastComma !== false ? ',' : '.';
        $position = (int)($lastComma !== false ? $lastComma : $lastDot);
        $isDecimal = substr_count($raw, $separator) === 1 && strlen($raw) - $position - 1 !== 3;
        $decimal = $isDecimal ? $separator : '';
    } else {
        $decimal = '';
    }
    if ($decimal === '') {
        $normalized = str_replace([',', '.'], '', $raw);
    } else {
        $thousands = $decimal === ',' ? '.' : ',';
        $normalized = str_replace($decimal, '.', str_replace($thousands, '', $raw));
    }
    $value = filter_var($normalized, FILTER_VALIDATE_FLOAT);
    return $value === false || $value <= 0 || $value > 10000000 ? null : round($value, 2);
}

/** Heuristically finds the invoice total and date in plain text. */
function parse_invoice_text(string $text): array
{
    $amount = null;
    $number = '(\d{1,3}(?:[.\s]\d{3})*(?:,\d{2})|\d+[.,]\d{2}|\d{1,3}(?:,\d{3})*\.\d{2})';
    $keywords = '(?:gesamtbetrag|rechnungsbetrag|rechnungssumme|endbetrag|zahlbetrag|zu\s+zahlen(?:der\s+betrag)?|gesamtsumme|bruttobetrag|summe\s+brutto|total|amount\s+due|gesamt|summe)';
    foreach (preg_split('/\R/u', $text) ?: [] as $line) {
        if (preg_match('/' . $keywords . '[^\d\n]{0,40}(?:€|eur)?\s*' . $number . '/iu', $line, $match) === 1) {
            $candidate = parse_invoice_amount($match[1]);
            if ($candidate !== null && ($amount === null || $candidate >= $amount)) {
                $amount = $candidate;
            }
        }
    }

    $date = null;
    if (preg_match('/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/', $text, $match) === 1 && checkdate((int)$match[2], (int)$match[1], (int)$match[3])) {
        $date = sprintf('%04d-%02d-%02d', (int)$match[3], (int)$match[2], (int)$match[1]);
    } elseif (preg_match('/\b(\d{4})-(\d{2})-(\d{2})\b/', $text, $match) === 1 && checkdate((int)$match[2], (int)$match[3], (int)$match[1])) {
        $date = $match[0];
    }
    return ['amount' => $amount, 'date' => $date, 'description' => null];
}

function invoice_command_available(string $command): bool
{
    if (!function_exists('shell_exec') || in_array('shell_exec', array_map('trim', explode(',', (string)ini_get('disable_functions'))), true)) {
        return false;
    }
    return trim((string)@shell_exec('command -v ' . escapeshellarg($command) . ' 2>/dev/null')) !== '';
}

/** Local fallback using pdftotext / tesseract when installed on the server. */
function extract_invoice_locally(string $file, string $mime): ?array
{
    $text = '';
    if ($mime === 'application/pdf' && invoice_command_available('pdftotext')) {
        $text = (string)@shell_exec('pdftotext -layout -q ' . escapeshellarg($file) . ' - 2>/dev/null');
    }
    if (trim($text) === '' && in_array($mime, ['application/pdf', 'image/jpeg', 'image/png'], true) && $mime !== 'application/pdf'
        && invoice_command_available('tesseract')) {
        $text = (string)@shell_exec('tesseract ' . escapeshellarg($file) . ' - -l deu+eng 2>/dev/null');
    }
    return trim($text) === '' ? null : parse_invoice_text($text) + ['source' => 'local'];
}

/** Uses the Google Gemini API (free tier available) to read the invoice. */
function extract_invoice_with_gemini(string $file, string $mime, string $apiKey, string $model): ?array
{
    $content = @file_get_contents($file);
    if ($content === false || !function_exists('curl_init')) {
        return ['error' => 'PHP-cURL ist auf dem Server nicht verfügbar.'];
    }
    $model = preg_replace('/[^a-z0-9.\-]/i', '', $model) ?: 'gemini-3.8-flash';
    $payload = [
        'contents' => [[
            'parts' => [
                ['text' => 'Lies diese Rechnung bzw. diesen Beleg. Gib den zu zahlenden Gesamtbetrag (brutto) als Zahl in Euro, das Rechnungsdatum als JJJJ-MM-TT und eine kurze Beschreibung (Aussteller, max. 80 Zeichen) zurück. Unbekannte Werte als null.'],
                ['inline_data' => ['mime_type' => $mime, 'data' => base64_encode($content)]],
            ],
        ]],
        'generationConfig' => [
            'temperature' => 0,
            'responseMimeType' => 'application/json',
            'responseSchema' => [
                'type' => 'OBJECT',
                'properties' => [
                    'amount' => ['type' => 'NUMBER', 'nullable' => true],
                    'date' => ['type' => 'STRING', 'nullable' => true],
                    'description' => ['type' => 'STRING', 'nullable' => true],
                ],
            ],
        ],
    ];
    @set_time_limit(60);
    // Minimal thinking keeps the request short; retry without it if the model rejects the option.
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
            CURLOPT_TIMEOUT => 25,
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
        return ['error' => 'Gemini-Anfrage fehlgeschlagen (HTTP ' . $status . ')' . ($detail !== '' ? ': ' . mb_substr($detail, 0, 200) : '') . '. Tipp: Unter Einstellungen ein schnelleres Modell (z. B. „flash-lite“) wählen und testen.'];
    }
    $text = json_decode($response, true)['candidates'][0]['content']['parts'][0]['text'] ?? null;
    $data = is_string($text) ? json_decode($text, true) : null;
    if (!is_array($data)) {
        return ['error' => 'Gemini lieferte keine auswertbare Antwort.'];
    }
    $amount = is_numeric($data['amount'] ?? null) && (float)$data['amount'] > 0 && (float)$data['amount'] <= 10000000 ? round((float)$data['amount'], 2) : null;
    $date = is_string($data['date'] ?? null) && valid_date($data['date']) ? $data['date'] : null;
    $description = is_string($data['description'] ?? null) ? mb_substr(trim($data['description']), 0, 80) : null;
    return ['amount' => $amount, 'date' => $date, 'description' => $description, 'source' => 'gemini'];
}

function extract_invoice_data(string $file, string $mime, ?string $model = null): array
{
    $apiKey = getenv('GEMINI_API_KEY') ?: '';
    $supported = ['application/pdf', 'image/jpeg', 'image/png'];
    $reason = $apiKey === '' ? 'GEMINI_API_KEY ist auf dem Server nicht gesetzt.' : null;
    if ($apiKey !== '' && in_array($mime, $supported, true)) {
        $result = extract_invoice_with_gemini($file, $mime, $apiKey, $model ?: (getenv('GEMINI_MODEL') ?: 'gemini-3.8-flash'));
        if (isset($result['error'])) {
            $reason = $result['error'];
        } elseif ($result !== null && $result['amount'] !== null) {
            return $result;
        } else {
            $reason = 'Gemini hat keinen Rechnungsbetrag gefunden.';
        }
    }
    $local = extract_invoice_locally($file, $mime);
    if ($local !== null && $local['amount'] !== null) {
        return $local;
    }
    return ['error' => $reason ?? 'Kein Betrag erkannt.'];
}

/** Lists Gemini models that support generateContent for the configured key. */
function list_gemini_models(string $apiKey): array
{
    if (!function_exists('curl_init')) {
        return ['error' => 'PHP-cURL ist auf dem Server nicht verfügbar.'];
    }
    $models = [];
    $pageToken = '';
    for ($page = 0; $page < 5; $page++) {
        $curl = curl_init('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100' . ($pageToken !== '' ? '&pageToken=' . rawurlencode($pageToken) : ''));
        curl_setopt_array($curl, [
            CURLOPT_HTTPHEADER => ['x-goog-api-key: ' . $apiKey],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
        ]);
        $response = curl_exec($curl);
        $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        curl_close($curl);
        $data = is_string($response) ? json_decode($response, true) : null;
        if ($status !== 200 || !is_array($data)) {
            $detail = is_array($data) ? (string)($data['error']['message'] ?? '') : '';
            return ['error' => 'Modelle konnten nicht geladen werden (HTTP ' . $status . ')' . ($detail !== '' ? ': ' . mb_substr($detail, 0, 200) : '')];
        }
        foreach ($data['models'] ?? [] as $model) {
            if (is_array($model) && is_string($model['name'] ?? null) && in_array('generateContent', $model['supportedGenerationMethods'] ?? [], true)) {
                $models[] = ['id' => preg_replace('#^models/#', '', $model['name']), 'name' => (string)($model['displayName'] ?? $model['name'])];
            }
        }
        $pageToken = (string)($data['nextPageToken'] ?? '');
        if ($pageToken === '') {
            break;
        }
    }
    usort($models, static fn(array $a, array $b): int => strcmp($a['id'], $b['id']));
    return ['models' => $models];
}

function configured_gemini_model(PDO $db): string
{
    $statement = $db->prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'gemini_model'");
    $statement->execute();
    $value = $statement->fetchColumn();
    return is_string($value) && $value !== '' ? $value : (getenv('GEMINI_MODEL') ?: 'gemini-3.8-flash');
}

/** Sends a tiny text prompt to measure whether the key/model respond quickly. */
function test_gemini_model(string $apiKey, string $model): array
{
    $model = preg_replace('/[^a-z0-9.\-]/i', '', $model) ?: '';
    $curl = curl_init('https://generativelanguage.googleapis.com/v1beta/models/' . $model . ':generateContent');
    curl_setopt_array($curl, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode(['contents' => [['parts' => [['text' => 'Antworte nur mit: OK']]]]]),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'x-goog-api-key: ' . $apiKey],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 25,
    ]);
    $started = microtime(true);
    $response = curl_exec($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $curlError = curl_error($curl);
    curl_close($curl);
    $seconds = round(microtime(true) - $started, 1);
    if (!is_string($response) || $status !== 200) {
        $detail = is_string($response) ? (string)(json_decode($response, true)['error']['message'] ?? '') : $curlError;
        return ['ok' => false, 'seconds' => $seconds, 'message' => 'HTTP ' . $status . ($detail !== '' ? ': ' . mb_substr($detail, 0, 200) : '')];
    }
    return ['ok' => true, 'seconds' => $seconds, 'message' => 'Modell antwortet'];
}
