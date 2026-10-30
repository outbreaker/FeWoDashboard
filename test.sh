#!/usr/bin/env bash
set -euo pipefail

image="${IMAGE_NAME:-fewodashboard-local}"
container="${CONTAINER_NAME:-fewodashboard-local}"
port="${PORT:-8080}"
base_url="http://127.0.0.1:${port}"
temp_dir="$(mktemp -d)"
trap 'rm -rf "$temp_dir"' EXIT

docker build --tag "$image" .
docker rm --force "$container" >/dev/null 2>&1 || true
docker run --detach \
  --name "$container" \
  --publish "${port}:80" \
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

grep -q 'Salz &amp; Kiefer' "$temp_dir/home.html"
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

printf 'Lokaler Test erfolgreich.\nWebseite: %s\nContainer: %s\nDemo-Login: demo@fewodashboard.local / DemoPass1234!\n' "$base_url" "$container"
