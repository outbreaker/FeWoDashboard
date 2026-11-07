<?php
declare(strict_types=1);

function google_route_failure_message(mixed $body, array $headers, string $key): string
{
    $message = 'Google Maps hat die Routenanfrage abgelehnt oder ist nicht erreichbar. Bitte Routes API, API-Schlüssel, Abrechnung und Kontingent prüfen.';
    $details = [];
    if (preg_match('#^HTTP/\S+\s+(\d{3})\b#', $headers[0] ?? '', $matches) === 1) {
        $details[] = 'HTTP ' . $matches[1];
    }

    $response = is_string($body) ? json_decode($body, true) : null;
    $error = is_array($response) && is_array($response['error'] ?? null) ? $response['error'] : [];
    $status = $error['status'] ?? null;
    if (is_string($status) && preg_match('/^[A-Z][A-Z0-9_]{0,63}$/D', $status) === 1) {
        $details[] = $status;
    }
    $description = $error['message'] ?? null;
    if (is_string($description)) {
        if ($key !== '') {
            $description = str_replace($key, '[geschwärzt]', $description);
        }
        $description = preg_replace('/[\x00-\x1F\x7F]+/', ' ', $description) ?? '';
        $description = trim(preg_replace('/\s+/', ' ', $description) ?? '');
        $description = mb_substr($description, 0, 300);
        if ($description !== '') {
            $details[] = $description;
        }
    }

    return $details ? $message . ' Details: ' . implode(' · ', $details) : $message;
}

function google_route_request(array $payload, string $key): array
{
    $context = stream_context_create(['http' => [
        'method' => 'POST', 'timeout' => 15, 'follow_location' => 0, 'ignore_errors' => true,
        'header' => "Content-Type: application/json\r\nX-Goog-Api-Key: $key\r\nX-Goog-FieldMask: routes.distanceMeters\r\n",
        'content' => json_encode($payload, JSON_THROW_ON_ERROR),
    ]]);
    $warning = null;
    set_error_handler(static function (int $severity, string $message) use (&$warning): bool { $warning = $message; return true; }, E_WARNING);
    try {
        $body = file_get_contents('https://routes.googleapis.com/directions/v2:computeRoutes', false, $context);
    } finally {
        restore_error_handler();
    }
    $headers = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : ($http_response_header ?? []);
    if ($body === false || $warning !== null || !preg_match('#^HTTP/\S+ 200\b#', $headers[0] ?? '')) {
        throw new RuntimeException(google_route_failure_message($body, $headers, $key));
    }
    try {
        $result = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new RuntimeException('Google Maps hat ungültige Routendaten geliefert.', 0, $error);
    }
    if (!is_array($result)) throw new RuntimeException('Google Maps hat keine verwertbare Route geliefert.');
    return $result;
}

function calculate_property_route(string $origin, string $destination, ?callable $request = null): array
{
    $key = getenv('GOOGLE_MAPS_API_KEY') ?: '';
    if ($key === '' || preg_match('/[\r\n]/', $key)) {
        throw new RuntimeException('Google Maps benötigt den serverseitigen GOOGLE_MAPS_API_KEY mit aktivierter Routes API. Alternativ tatsächliche Kilometer mit Quelle manuell erfassen.');
    }
    $request ??= 'google_route_request';
    $distances = [];
    foreach ([[$origin, $destination], [$destination, $origin]] as [$from, $to]) {
        $result = $request([
            'origin' => ['address' => $from], 'destination' => ['address' => $to],
            'travelMode' => 'DRIVE', 'routingPreference' => 'TRAFFIC_UNAWARE',
            'computeAlternativeRoutes' => false,
        ], $key);
        $meters = $result['routes'][0]['distanceMeters'] ?? null;
        if (!is_numeric($meters) || !is_finite((float)$meters) || round((float)$meters / 1000, 2) <= 0 || $meters > 10000000) {
            throw new RuntimeException('Google Maps hat keine gültige Straßenstrecke gefunden. Bitte Start- und Zieladresse prüfen.');
        }
        $distances[] = round((float)$meters / 1000, 2);
    }
    return ['outbound_km' => $distances[0], 'return_km' => $distances[1]];
}
