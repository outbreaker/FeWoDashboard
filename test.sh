#!/usr/bin/env bash
set -euo pipefail

image="${IMAGE_NAME:-fewodashboard-local}"
container="${CONTAINER_NAME:-fewodashboard-local}"
port="${PORT:-8080}"
base_url="http://127.0.0.1:${port}"
temp_dir="$PWD/.smoke-runtime-$$"
mkdir -m 700 "$temp_dir"
smoke_overrides=false
cleanup() {
  if [[ "$smoke_overrides" == true ]]; then
    if ! docker exec "$container" sh -c 'rm -f /usr/local/etc/php/conf.d/smoke.ini /tmp/smoke-external-services.php /tmp/smoke-verification-mail && apachectl graceful'; then
      echo "Testkonfiguration konnte nicht entfernt werden; Container wird gestoppt." >&2
      docker rm --force "$container" >/dev/null 2>&1 || true
    fi
  fi
  rm -rf "$temp_dir"
}
trap cleanup EXIT

container_php() {
  docker exec -i "$container" php -r "$1"
}

: "${COMPOSER_AUTH:?Set COMPOSER_AUTH with a GitHub OAuth token to install the locked PHP dependencies}"
docker build --secret id=composer_auth,env=COMPOSER_AUTH --tag "$image" .
docker rm --force "$container" >/dev/null 2>&1 || true
docker run --detach \
  --name "$container" \
  --publish "${port}:80" \
  --env ADMIN_REGISTRATION_CODE=smoke-admin-code \
  --env APP_URL="$base_url" \
  --env INVITATION_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
  --env APP_STORAGE_PATH=/var/www/html/storage \
  --tmpfs /var/lib/fewodashboard:rw,noexec,nosuid,size=64m \
  "$image"

ready=false
for _ in $(seq 1 40); do
  if curl --fail --silent "$base_url/" >"$temp_dir/home.html"; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  docker logs "$container"
  echo "Die lokale Anwendung ist nicht gestartet." >&2
  exit 1
fi

smoke_overrides=true
docker cp tests/fixtures/oauth_router.php "$container:/tmp/smoke-external-services.php"
docker exec "$container" sh -c 'touch /tmp/smoke-verification-mail && chmod 666 /tmp/smoke-verification-mail && printf "%s\n" "auto_prepend_file=/tmp/smoke-external-services.php" "sendmail_path=/usr/bin/tee -a /tmp/smoke-verification-mail" > /usr/local/etc/php/conf.d/smoke.ini && apachectl graceful'

container_php 'require "/var/www/html/api/vendor/autoload.php"; $sync = new \GuzzleHttp\Client(); $async = \Http\Adapter\Guzzle7\Client::createWithConfig([]); if (!extension_loaded("mbstring") || !($sync instanceof \Psr\Http\Client\ClientInterface) || !($async instanceof \Http\Client\HttpAsyncClient)) exit(1); new \Minishlink\WebPush\WebPush([], [], $sync, null, null, $async);'

grep -q 'Salz &amp; Kiefer' "$temp_dir/home.html"
docker exec "$container" sh -c "printf '%s' '<?php echo \"configuration\";' > /var/www/html/fewodashboard-config.php.tmp"
config_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "$base_url/fewodashboard-config.php.tmp")"
if [[ "$config_status" != 403 ]]; then
  echo "Eine temporäre Datenbankkonfiguration ist öffentlich erreichbar." >&2
  exit 1
fi
docker exec "$container" sh -c 'mkdir -p /var/www/html/storage/documents/tenant-1/property-1 && echo private > /var/www/html/storage/documents/tenant-1/property-1/test.pdf && chown -R www-data:www-data /var/www/html/storage'
for path in /storage /storage/documents/tenant-1/property-1/test.pdf /STORAGE/documents/tenant-1/property-1/test.pdf; do
  status="$(curl --silent --output /dev/null --write-out '%{http_code}' "$base_url$path")"
  if [[ "$status" != 403 ]]; then
    echo "Dokumentenspeicher ist nicht geschützt: $path (HTTP $status)." >&2
    exit 1
  fi
done
docker exec "$container" sh -c 'mkdir -p /var/www/html/pr-17 && cp -R /var/www/html/api /var/www/html/pr-17/api && cp /var/www/html/.htaccess /var/www/html/pr-17/.htaccess'
pr_session="$(curl --fail --silent --cookie-jar "$temp_dir/pr-cookies" "$base_url/pr-17/api/session")"
grep -q '"csrf"' <<<"$pr_session"
pr_config="$(curl --fail --silent --cookie "$temp_dir/pr-cookies" "$base_url/pr-17/api/auth/config")"
grep -q '"admin_setup_required":true' <<<"$pr_config"
session="$(curl --fail --silent --cookie-jar "$temp_dir/cookies" "$base_url/api/session")"
csrf="$(sed -n 's/.*"csrf":"\([^"]*\)".*/\1/p' <<<"$session")"
if [[ -z "$csrf" ]]; then
  echo "CSRF-Token konnte nicht aus der API gelesen werden." >&2
  exit 1
fi

curl --fail --silent \
  --cookie "$temp_dir/cookies" \
  --cookie-jar "$temp_dir/cookies" \
  --header "X-CSRF-Token: $csrf" \
  --header 'Content-Type: application/json' \
  --data '{"email":"demo@fewodashboard.local","password":"DemoPass1234!"}' \
  "$base_url/api/login" >"$temp_dir/login.json"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/properties" >"$temp_dir/properties.json"
grep -q 'Dünenblick' "$temp_dir/properties.json"
property_id="$(container_php '$data = json_decode(stream_get_contents(STDIN), true); echo $data["properties"][0]["id"] ?? "";' <"$temp_dir/properties.json")"
tenant_id="$(container_php '$data = json_decode(stream_get_contents(STDIN), true); echo $data["properties"][0]["tenant_id"] ?? "";' <"$temp_dir/properties.json")"
if [[ -z "$property_id" || -z "$tenant_id" ]]; then
  echo "Demo-Ferienwohnung konnte nicht ausgelesen werden." >&2
  exit 1
fi

api_request_status() {
  expected="$6"
  status="$(curl --silent --output "$temp_dir/response.json" --write-out '%{http_code}' \
    --request "$1" --cookie "$2" --cookie-jar "$2" \
    --header "X-CSRF-Token: $3" --header 'Content-Type: application/json' \
    --header "X-Tenant-ID: ${7:-}" \
    --data "$5" "$base_url$4")"
  if [[ "$status" != "$expected" ]]; then
    cat "$temp_dir/response.json" >&2
    echo "Erwarteter HTTP-Status $expected für $4, erhalten: $status" >&2
    exit 1
  fi
}

admin_cookies="$temp_dir/admin-cookies"
admin_session="$(curl --fail --silent --cookie-jar "$admin_cookies" "$base_url/api/session")"
admin_csrf="$(sed -n 's/.*"csrf":"\([^"]*\)".*/\1/p' <<<"$admin_session")"
api_request_status POST "$admin_cookies" "$admin_csrf" /api/register \
  '{"name":"Erster Admin","email":"admin@fewodashboard.local","password":"AdminPass12345!","password_confirmation":"AdminPass12345!","registration_code":"smoke-admin-code","privacy_policy_accepted":true,"usage_notice_accepted":true}' 422
api_request_status POST "$admin_cookies" "$admin_csrf" /api/register \
  '{"name":"Erster Admin","email":"admin@fewodashboard.local","password":"AdminPass12345!","password_confirmation":"AdminPass12345!","registration_code":"smoke-admin-code","privacy_policy_accepted":true,"usage_notice_accepted":true,"captcha_token":"valid-captcha"}' 201
api_request_status POST "$admin_cookies" "$admin_csrf" /api/login \
  '{"email":"admin@fewodashboard.local","password":"AdminPass12345!"}' 403
verification_token() {
  docker exec "$container" php -r '$mail=file_get_contents("/tmp/smoke-verification-mail"); preg_match_all("/token=([A-Za-z0-9_-]{43})/", $mail, $matches); echo end($matches[1]) ?: "";'
}
admin_token="$(verification_token)"
if [[ -z "$admin_token" ]]; then
  echo "Admin-Bestätigungslink wurde nicht versendet." >&2
  exit 1
fi
api_request_status GET "$admin_cookies" "$admin_csrf" "/api/email-verification/confirm?token=$admin_token" '' 303
api_request_status POST "$admin_cookies" "$admin_csrf" /api/login \
  '{"email":"admin@fewodashboard.local","password":"AdminPass12345!"}' 200
shared_cookies="$temp_dir/shared-cookies"
shared_session="$(curl --fail --silent --cookie-jar "$shared_cookies" "$base_url/api/session")"
shared_csrf="$(sed -n 's/.*"csrf":"\([^"]*\)".*/\1/p' <<<"$shared_session")"
api_request_status POST "$admin_cookies" "$admin_csrf" "/api/tenants/$tenant_id/invitations" \
  '{"role":"viewer","sender_email":"smoke-invitations@fewodashboard.local"}' 201
invitation_code="$(container_php '$data = json_decode(stream_get_contents(STDIN), true); echo $data["code"] ?? "";' <"$temp_dir/response.json")"
api_request_status POST "$shared_cookies" "$shared_csrf" /api/register \
  "{\"name\":\"Geteilter Benutzer\",\"email\":\"shared@fewodashboard.local\",\"password\":\"SharedPass12345!\",\"password_confirmation\":\"SharedPass12345!\",\"invitation_code\":\"$invitation_code\",\"privacy_policy_accepted\":true,\"usage_notice_accepted\":true,\"captcha_token\":\"valid-captcha\"}" 201
api_request_status POST "$shared_cookies" "$shared_csrf" /api/login \
  '{"email":"shared@fewodashboard.local","password":"SharedPass12345!"}' 403
shared_token="$(verification_token)"
if [[ -z "$shared_token" || "$shared_token" == "$admin_token" ]]; then
  echo "Bestätigungslink für den geteilten Benutzer wurde nicht versendet." >&2
  exit 1
fi
api_request_status GET "$shared_cookies" "$shared_csrf" "/api/email-verification/confirm?token=$shared_token" '' 303
api_request_status POST "$shared_cookies" "$shared_csrf" /api/login \
  '{"email":"shared@fewodashboard.local","password":"SharedPass12345!"}' 200
shared_id="$(container_php '$data = json_decode(stream_get_contents(STDIN), true); echo $data["user"]["id"] ?? "";' <"$temp_dir/response.json")"
if [[ -z "$shared_id" ]] || ! grep -q '"account_status":"active"' "$temp_dir/response.json"; then
  echo "Das bestätigte Konto ist nicht aktiv." >&2
  exit 1
fi

curl --fail --silent --cookie "$shared_cookies" "$base_url/api/tenants" >"$temp_dir/shared-tenants.json"
grep -q '"role":"viewer"' "$temp_dir/shared-tenants.json"
curl --fail --silent --cookie "$shared_cookies" "$base_url/api/properties" >"$temp_dir/shared-properties.json"
grep -q '"can_edit":false' "$temp_dir/shared-properties.json"
readonly_status="$(curl --silent --output "$temp_dir/readonly.json" --write-out '%{http_code}' \
  --cookie "$shared_cookies" --cookie-jar "$shared_cookies" --header "X-CSRF-Token: $shared_csrf" \
  --header 'Content-Type: application/json' \
  --data "{\"property_id\":$property_id,\"kind\":\"income\",\"category\":\"Test\",\"amount\":10,\"transaction_date\":\"2026-03-01\"}" \
  "$base_url/api/transactions")"
if [[ "$readonly_status" != 403 ]]; then
  echo "Ein Benutzer mit Leserechten konnte Finanzdaten bearbeiten." >&2
  exit 1
fi

api_request_status PUT "$admin_cookies" "$admin_csrf" "/api/tenants/$tenant_id/members/$shared_id" \
  '{"role":"user"}' 200
api_request_status POST "$shared_cookies" "$shared_csrf" /api/transactions \
  "{\"property_id\":$property_id,\"kind\":\"income\",\"category\":\"Direktbuchung\",\"amount\":10,\"transaction_date\":\"2026-03-02\"}" 201
api_request_status POST "$shared_cookies" "$shared_csrf" /api/properties \
  '{"name":"Nicht erlaubtes Objekt"}' 403 "$tenant_id"
api_request_status PUT "$admin_cookies" "$admin_csrf" "/api/tenants/$tenant_id/members/$shared_id" \
  '{"role":"owner"}' 200
api_request_status POST "$shared_cookies" "$shared_csrf" /api/properties \
  '{"name":"Freigegebenes Objekt","purchase_price":1000,"building_share":80,"land_share":20,"depreciation_rate":2}' 201 "$tenant_id"

post_json() {
  curl --fail --silent \
    --cookie "$temp_dir/cookies" \
    --cookie-jar "$temp_dir/cookies" \
    --header "X-CSRF-Token: $csrf" \
    --header "X-Tenant-ID: $tenant_id" \
    --header 'Content-Type: application/json' \
    --data "$2" "$base_url$1"
}

docker exec --env "TEST_USER_ID=$shared_id" "$container" php -r '$db=new PDO("sqlite:/var/lib/fewodashboard/database.sqlite"); $user=(int)getenv("TEST_USER_ID"); $insert=$db->prepare("INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, datetime(\"now\", \"+1 hour\"))"); foreach (["smoke-reset-token-1-123456789012345678901234", "smoke-reset-token-2-123456789012345678901234"] as $token) $insert->execute([$user, hash("sha256", $token)]);'
post_json /api/password-reset/confirm '{"token":"smoke-reset-token-1-123456789012345678901234","password":"ChangedDemoPass1234!","password_confirmation":"ChangedDemoPass1234!"}' >"$temp_dir/password-reset.json"
reset_status="$(curl --silent --output "$temp_dir/invalidated-reset.json" --write-out '%{http_code}' \
  --cookie "$temp_dir/cookies" --cookie-jar "$temp_dir/cookies" \
  --header "X-CSRF-Token: $csrf" --header 'Content-Type: application/json' \
  --data '{"token":"smoke-reset-token-2-123456789012345678901234","password":"ChangedDemoPass5678!","password_confirmation":"ChangedDemoPass5678!"}' \
  "$base_url/api/password-reset/confirm")"
if [[ "$reset_status" != 422 ]]; then
  echo "Ein zweiter Passwort-Reset-Link blieb nach dem Zurücksetzen gültig." >&2
  exit 1
fi

post_json /api/properties '{"name":"AfA-Testobjekt","address":"Teststraße 1","purchase_price":250000,"purchase_date":"2025-01-15","afa_start_date":"2025-01-15","living_area":75,"inventory_price":12000,"building_share":75,"land_share":25,"depreciation_rate":2.5}' >"$temp_dir/new-property.json"
afa_property_id="$(container_php '$data=json_decode(stream_get_contents(STDIN), true); echo $data["id"] ?? "";' <"$temp_dir/new-property.json")"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/properties" >"$temp_dir/properties-with-afa.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); foreach ($data["properties"] ?? [] as $property) if ($property["name"] === "AfA-Testobjekt") { if ((float)$property["inventory_price"] != 12000 || (float)$property["building_share"] != 75 || (float)$property["depreciation_rate"] != 2.5 || ($property["afa_start_date"] ?? "") !== "2025-01-15") exit(1); exit(0); } exit(1);' <"$temp_dir/properties-with-afa.json"
post_json /api/properties '{"name":"AfA-Abschluss","purchase_price":1000,"purchase_date":"2020-01-01","afa_start_date":"2020-01-01","building_share":100,"land_share":0,"depreciation_rate":100}' >"$temp_dir/afa-exhausted-property.json"
exhausted_property_id="$(container_php '$data=json_decode(stream_get_contents(STDIN), true); echo $data["id"] ?? "";' <"$temp_dir/afa-exhausted-property.json")"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/tax/euer?year=2026&property_id=$exhausted_property_id" >"$temp_dir/afa-exhausted.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); if (($data["afa_total"] ?? -1) != 0 || ($data["afa"][0]["remaining_depreciable"] ?? -1) != 0) exit(1);' <"$temp_dir/afa-exhausted.json"
post_json /api/transactions "{\"property_id\":$property_id,\"kind\":\"income\",\"category\":\"Direktbuchung\",\"amount\":55,\"transaction_date\":\"2026-03-01\"}" >/dev/null
post_json /api/transactions "{\"property_id\":$afa_property_id,\"kind\":\"income\",\"category\":\"Direktbuchung\",\"amount\":1000,\"transaction_date\":\"2026-03-01\"}" >/dev/null
post_json /api/transactions "{\"property_id\":$afa_property_id,\"kind\":\"expense\",\"category\":\"Kreditrate\",\"amount\":400,\"transaction_date\":\"2026-03-01\"}" >/dev/null
post_json /api/transactions "{\"property_id\":$afa_property_id,\"kind\":\"expense\",\"category\":\"Tilgung\",\"amount\":300,\"transaction_date\":\"2026-03-01\"}" >/dev/null
post_json /api/transactions "{\"property_id\":$afa_property_id,\"kind\":\"expense\",\"category\":\"Zinsen\",\"amount\":100,\"transaction_date\":\"2026-03-01\"}" >/dev/null
post_json /api/transactions "{\"property_id\":$afa_property_id,\"kind\":\"expense\",\"category\":\"Grundsteuer\",\"amount\":100,\"transaction_date\":\"2026-03-01\"}" >/dev/null
post_json /api/property-tax/payments "{\"property_id\":$afa_property_id,\"payment_date\":\"2026-03-01\",\"amount\":100,\"description\":\"Bereits als Ausgabe erfasst\"}" >/dev/null
post_json /api/property-tax/payments "{\"property_id\":$afa_property_id,\"payment_date\":\"2026-03-02\",\"amount\":50,\"description\":\"Separate Grundsteuerzahlung\"}" >/dev/null
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/tax/euer?year=2026&property_id=$afa_property_id" >"$temp_dir/euer-tax.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); foreach (["expenses" => 950, "deductible_expenses" => 250, "taxable_result_before_afa" => 750, "afa_total" => 4687.5, "taxable_result_after_afa" => -3937.5] as $field => $expected) { if (!isset($data[$field]) || $data[$field] != $expected) { fwrite(STDERR, "Steuerreport: $field erwartet $expected, erhalten " . json_encode($data[$field] ?? null) . "\n"); exit(1); } }' <"$temp_dir/euer-tax.json"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/export.euer.csv?year=2026" >"$temp_dir/euer.csv"
grep -q 'Grundsteuer' "$temp_dir/euer.csv"
grep -q 'AfA' "$temp_dir/euer.csv"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/export.euer.csv?year=2026&property_id=$afa_property_id" >"$temp_dir/euer-property.csv"
if grep -q 'Dünenblick' "$temp_dir/euer-property.csv"; then
  echo "Der CSV-Export enthält eine nicht ausgewählte Ferienwohnung." >&2
  exit 1
fi
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/forecast?method=average&property_id=$afa_property_id" >"$temp_dir/property-forecast.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); $point=$data["forecast"][0] ?? []; $months=(int)date("Y")*12+(int)date("n")-(2026*12+3)+1; if (($data["history_months"] ?? 0) != $months || ($data["history_from"] ?? "") !== "2026-03" || ($point["income"] ?? 0) != round(1000/$months, 2) || ($point["expense"] ?? 0) != round(900/$months, 2)) exit(1);' <"$temp_dir/property-forecast.json"

post_json /api/loans "{\"property_id\":$property_id,\"bank\":\"Demo Bank\",\"principal\":100000,\"interest_rate\":3,\"repayment_rate\":2,\"term_months\":360,\"start_date\":\"2026-01-01\"}" >"$temp_dir/loan.json"
loan_id="$(container_php '$data = json_decode(stream_get_contents(STDIN), true); echo $data["id"] ?? "";' <"$temp_dir/loan.json")"
post_json "/api/loans/$loan_id/extra-payments" '{"payment_date":"2026-02-15","amount":1000}' >/dev/null
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/loans" >"$temp_dir/loans.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); foreach ($data["loans"] as $loan) if (($loan["bank"] ?? "") === "Demo Bank") { $first=$loan["schedule"][0] ?? []; $second=$loan["schedule"][1] ?? []; if (($first["interest"] ?? 0) != 250 || !isset($loan["remaining_balance"]) || ($loan["fixed_payment"] ?? true) || ($second["extra_payment"] ?? 0) != 1000 || ($second["interest"] ?? 0) >= ($first["interest"] ?? 0) || ($second["balance"] ?? 100000) >= ($first["balance"] ?? 100000)) exit(1); exit(0); } exit(1);' <"$temp_dir/loans.json"
post_json /api/loans "{\"property_id\":$property_id,\"bank\":\"Festzins Bank\",\"principal\":100000,\"interest_rate\":3,\"monthly_payment\":5000,\"term_months\":360,\"start_date\":\"2026-01-01\"}" >"$temp_dir/fixed-loan.json"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/loans?property_id=$property_id" >"$temp_dir/fixed-loans.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); foreach ($data["loans"] as $loan) if (($loan["bank"] ?? "") === "Festzins Bank") { if (($loan["schedule"][0]["interest"] ?? 0) != 250 || ($loan["schedule"][0]["principal"] ?? 0) != 4750 || ($loan["monthly_payment"] ?? 0) != 5000 || ($loan["schedule"][count($loan["schedule"]) - 1]["balance"] ?? 1) != 0 || !($loan["fixed_payment"] ?? false)) exit(1); exit(0); } exit(1);' <"$temp_dir/fixed-loans.json"

booking="{\"property_id\":$property_id,\"booking_number\":\"DEMO-2026-001\",\"guest_name\":\"Demo Gast\",\"platform\":\"Direkt\",\"arrival\":\"2026-11-02\",\"departure\":\"2026-11-05\",\"amount\":450,\"fees\":20,\"payout\":430}"
post_json /api/bookings/import "{\"bookings\":[$booking]}" >"$temp_dir/import.json"
grep -q '"inserted":1' "$temp_dir/import.json"
post_json /api/bookings/import "{\"bookings\":[$booking]}" >"$temp_dir/duplicate.json"
grep -q '"duplicates":1' "$temp_dir/duplicate.json"
post_json /api/calendar/blocks "{\"property_id\":$property_id,\"start_date\":\"2026-11-10\",\"end_date\":\"2026-11-12\",\"description\":\"Eigennutzung\"}" >"$temp_dir/block.json"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/calendar?property_id=$property_id&year=2026&month=11" >"$temp_dir/calendar.json"
grep -q '"occupied_nights":3' "$temp_dir/calendar.json"
grep -q '"description":"Eigennutzung"' "$temp_dir/calendar.json"
blocked_booking='{"property_id":%s,"booking_number":"BLOCKED-DEMO","arrival":"2026-11-10","departure":"2026-11-11","amount":100,"fees":0,"payout":100}'
printf -v blocked_booking "$blocked_booking" "$property_id"
blocked_booking_status="$(curl --silent --output "$temp_dir/blocked-booking.json" --write-out '%{http_code}' \
  --cookie "$temp_dir/cookies" --cookie-jar "$temp_dir/cookies" \
  --header "X-CSRF-Token: $csrf" --header 'Content-Type: application/json' \
  --data "{\"bookings\":[$blocked_booking]}" "$base_url/api/bookings/import")"
if [[ "$blocked_booking_status" != 409 ]]; then
  echo "Ein Buchungsimport konnte eine gesperrte Zeit belegen." >&2
  exit 1
fi
block_conflict_status="$(curl --silent --output "$temp_dir/block-conflict.json" --write-out '%{http_code}' \
  --cookie "$temp_dir/cookies" --cookie-jar "$temp_dir/cookies" \
  --header "X-CSRF-Token: $csrf" --header 'Content-Type: application/json' \
  --data "{\"property_id\":$property_id,\"start_date\":\"2026-11-04\",\"end_date\":\"2026-11-06\",\"description\":\"Konflikt\"}" \
  "$base_url/api/calendar/blocks")"
if [[ "$block_conflict_status" != 409 ]]; then
  echo "Eine Kalendersperrung konnte eine Buchung überschneiden." >&2
  exit 1
fi
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/analytics?from=2026-11-01&to=2026-11-30&group=week" >"$temp_dir/analytics.json"
grep -q '"group":"week"' "$temp_dir/analytics.json"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/forecast?method=seasonal" >"$temp_dir/forecast.json"
grep -q '"method":"seasonal"' "$temp_dir/forecast.json"
current_month_start="$(date -u +%Y-%m-01)"
post_json /api/recurring-expenses "{\"property_id\":$property_id,\"category\":\"Strom\",\"amount\":50,\"description\":\"Stadtwerke\",\"interval_months\":1,\"start_date\":\"$current_month_start\"}" >"$temp_dir/recurring-expense.json"
recurring_id="$(container_php '$data=json_decode(stream_get_contents(STDIN), true); echo $data["id"] ?? "";' <"$temp_dir/recurring-expense.json")"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/forecast?method=average&years=3" >"$temp_dir/forecast-with-recurring.json"
container_php '$data=json_decode(stream_get_contents(STDIN), true); if (($data["forecast_years"] ?? 0) != 3 || count($data["annual_forecast"] ?? []) != 3 || ($data["forecast"][0]["recurring_expenses"] ?? 0) != 50) exit(1);' <"$temp_dir/forecast-with-recurring.json"
invalid_forecast_status="$(curl --silent --output "$temp_dir/invalid-forecast.json" --write-out '%{http_code}' --cookie "$temp_dir/cookies" "$base_url/api/forecast?years=0")"
if [[ "$invalid_forecast_status" != 422 ]]; then
  echo "Ein ungültiger Prognosezeitraum wurde akzeptiert." >&2
  exit 1
fi
api_request_status DELETE "$temp_dir/cookies" "$csrf" "/api/recurring-expenses/$recurring_id" '{}' 200
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/recurring-expenses" >"$temp_dir/recurring-expenses.json"
if grep -q 'Stadtwerke' "$temp_dir/recurring-expenses.json"; then
  echo "Eine beendete regelmäßige Ausgabe wird weiterhin als aktiv angezeigt." >&2
  exit 1
fi
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/tax/euer?year=2026" >"$temp_dir/euer.json"
grep -q '"afa_total"' "$temp_dir/euer.json"
post_json /api/property-tax "{\"property_id\":$property_id,\"annual_amount\":600,\"interval_months\":3,\"next_due\":\"2026-12-01\"}" >/dev/null
post_json /api/property-tax/payments "{\"property_id\":$property_id,\"payment_date\":\"2026-03-01\",\"amount\":150,\"description\":\"Grundsteuer Demo\"}" >/dev/null
post_json /api/password-reset '{"email":"unknown@example.invalid","captcha_token":"valid-captcha"}' >"$temp_dir/reset.json"
grep -q 'message' "$temp_dir/reset.json"

printf '%s' '%PDF-1.4
%%EOF
' >"$temp_dir/demo.pdf"
curl --fail --silent \
  --cookie "$temp_dir/cookies" \
  --cookie-jar "$temp_dir/cookies" \
  --header "X-CSRF-Token: $csrf" \
  --form "property_id=$property_id" \
  --form 'document_type=Rechnung' \
  --form "file=@$temp_dir/demo.pdf;type=application/pdf" \
  "$base_url/api/documents" >"$temp_dir/document.json"
document_id="$(container_php '$data=json_decode(stream_get_contents(STDIN), true); echo $data["id"] ?? "";' <"$temp_dir/document.json")"
curl --fail --silent --cookie "$temp_dir/cookies" "$base_url/api/documents/$document_id/download" >"$temp_dir/download.pdf"
grep -q '%PDF-1.4' "$temp_dir/download.pdf"
unauthorized_download_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "$base_url/api/documents/$document_id/download")"
if [[ "$unauthorized_download_status" != 401 ]]; then
  echo "Ein Dokument wurde ohne Anmeldung ausgeliefert." >&2
  exit 1
fi

printf 'Lokaler Test erfolgreich.\nWebseite: %s\nContainer: %s\nDemo-Login (nur lokal): demo@fewodashboard.local / DemoPass1234!\n' "$base_url" "$container"
