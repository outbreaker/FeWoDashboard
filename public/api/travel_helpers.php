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

function configured_route_providers(): array
{
    $googleKey = getenv('GOOGLE_MAPS_API_KEY') ?: '';
    $openRouteServiceKey = getenv('OPENROUTESERVICE_API_KEY') ?: '';
    return [
        'google' => $googleKey !== '' && preg_match('/[\r\n]/', $googleKey) !== 1,
        'openrouteservice' => $openRouteServiceKey !== '' && preg_match('/[\r\n]/', $openRouteServiceKey) !== 1,
    ];
}

function openrouteservice_failure_message(int $status, array $result, string $key): string
{
    $providerMessage = $result['error']['message'] ?? $result['message'] ?? null;
    if (!is_string($providerMessage)) {
        return 'OpenRouteService hat die Anfrage abgelehnt (HTTP ' . $status . '). API-Schlüssel, Kontingent und Adressen prüfen.';
    }
    if (str_contains(strtolower($providerMessage), 'approximated route distance must not be greater than 6000000')) {
        return 'OpenRouteService konnte die Adressen vermutlich einem falschen Ort zuordnen (Routenlimit 6.000 km). Bitte Straße, Hausnummer, Postleitzahl und Ort prüfen.';
    }
    if ($key !== '') {
        $providerMessage = str_replace($key, '[geschwärzt]', $providerMessage);
    }
    $providerMessage = trim(preg_replace('/\s+/', ' ', preg_replace('/[\x00-\x1F\x7F]+/', ' ', $providerMessage) ?? '') ?? '');
    $providerMessage = mb_substr($providerMessage, 0, 240);
    return 'OpenRouteService hat die Anfrage abgelehnt (HTTP ' . $status . ').'
        . ($providerMessage !== '' ? ' ' . $providerMessage : ' API-Schlüssel, Kontingent und Adressen prüfen.');
}

function openrouteservice_api_request(string $url, string $key, ?array $payload = null): array
{
    if (!function_exists('curl_init')) {
        throw new RuntimeException('OpenRouteService benötigt die PHP-cURL-Erweiterung.');
    }
    $curl = curl_init($url);
    if ($curl === false) {
        throw new RuntimeException('OpenRouteService-Anfrage konnte nicht vorbereitet werden.');
    }
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_HTTPHEADER => ['Authorization: ' . $key, 'Accept: application/json', 'Content-Type: application/json'],
    ]);
    if ($payload !== null) {
        curl_setopt($curl, CURLOPT_POST, true);
        curl_setopt($curl, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR));
    }
    $body = curl_exec($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $curlError = curl_error($curl);
    curl_close($curl);
    if (!is_string($body)) {
        throw new RuntimeException('OpenRouteService ist nicht erreichbar.' . ($curlError !== '' ? ' ' . mb_substr($curlError, 0, 180) : ''));
    }
    try {
        $result = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new RuntimeException('OpenRouteService hat ungültige Routendaten geliefert.', 0, $error);
    }
    if ($status < 200 || $status >= 300 || !is_array($result)) {
        throw new RuntimeException(openrouteservice_failure_message($status, $result, $key));
    }
    return $result;
}

function openrouteservice_geocode(string $address, string $key, ?callable $request = null): array
{
    $url = 'https://api.heigit.org/pelias/v1/search?' . http_build_query([
        'text' => $address, 'size' => 1, 'boundary.country' => 'DE',
    ]);
    $result = $request === null ? openrouteservice_api_request($url, $key) : $request($url, $key);
    $coordinates = $result['features'][0]['geometry']['coordinates'] ?? null;
    if (!is_array($coordinates) || count($coordinates) < 2
        || !is_numeric($coordinates[0]) || !is_numeric($coordinates[1])
        || !is_finite((float)$coordinates[0]) || !is_finite((float)$coordinates[1])
        || abs((float)$coordinates[0]) > 180 || abs((float)$coordinates[1]) > 90) {
        throw new RuntimeException('OpenRouteService konnte die Adresse nicht eindeutig geocodieren. Bitte Start- und Zieladresse prüfen.');
    }
    return [(float)$coordinates[0], (float)$coordinates[1]];
}

function openrouteservice_distance(array $origin, array $destination, string $key, ?callable $request = null): float
{
    $url = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/json';
    $payload = ['coordinates' => [$origin, $destination]];
    $result = $request === null
        ? openrouteservice_api_request($url, $key, $payload)
        : $request($url, $key, $payload);
    $meters = $result['routes'][0]['summary']['distance'] ?? null;
    if (!is_numeric($meters) || !is_finite((float)$meters) || round((float)$meters / 1000, 2) <= 0 || $meters > 10000000) {
        throw new RuntimeException('OpenRouteService hat keine gültige Straßenstrecke gefunden. Bitte Start- und Zieladresse prüfen.');
    }
    return round((float)$meters / 1000, 2);
}

function calculate_openrouteservice_route(string $origin, string $destination, ?callable $request = null): array
{
    $key = getenv('OPENROUTESERVICE_API_KEY') ?: '';
    if ($key === '' || preg_match('/[\r\n]/', $key)) {
        throw new RuntimeException('OpenRouteService benötigt den serverseitigen OPENROUTESERVICE_API_KEY. Alternativ tatsächliche Kilometer mit Quelle manuell erfassen.');
    }
    if ($request !== null) {
        $route = $request($origin, $destination, $key);
        $outbound = $route['outbound_km'] ?? null;
        $return = $route['return_km'] ?? null;
        foreach ([$outbound, $return] as $distance) {
            if (!is_numeric($distance) || !is_finite((float)$distance) || round((float)$distance, 2) <= 0 || $distance > 10000) {
                throw new RuntimeException('OpenRouteService hat keine gültige Straßenstrecke gefunden. Bitte Start- und Zieladresse prüfen.');
            }
        }
        return ['outbound_km' => round((float)$outbound, 2), 'return_km' => round((float)$return, 2)];
    }
    $originCoordinates = openrouteservice_geocode($origin, $key);
    $destinationCoordinates = openrouteservice_geocode($destination, $key);
    return [
        'outbound_km' => openrouteservice_distance($originCoordinates, $destinationCoordinates, $key),
        'return_km' => openrouteservice_distance($destinationCoordinates, $originCoordinates, $key),
    ];
}
