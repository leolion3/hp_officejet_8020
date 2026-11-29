#!/usr/bin/env bash
set -uo pipefail

OUT="ink_context.txt"
PRINTER_HOST="192.168.4.217"
PRINTER_SCHEME="https"
PRINTER_PORT="443"
PRINTER_USERNAME="admin"
PRINTER_PASSWORD=""

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

BASE_URL="${PRINTER_SCHEME}://${PRINTER_HOST}:${PRINTER_PORT}"
CURL_AUTH=()
if [[ -n "${PRINTER_PASSWORD:-}" ]]; then
  CURL_AUTH=(-u "${PRINTER_USERNAME:-admin}:${PRINTER_PASSWORD}" --anyauth)
fi

fetch_endpoint() {
  local path="$1"
  local label="$2"
  local tmp_body
  tmp_body="$(mktemp)"
  local code
  code="$(curl -sk "${CURL_AUTH[@]}" --max-time 10 -o "$tmp_body" -w "%{http_code}" "${BASE_URL}${path}" || echo "ERR")"
  printf "\n===== %s (%s) [HTTP %s] =====\n" "$label" "$path" "$code" >> "$OUT"
  if [[ "$code" == "200" ]]; then
    cat "$tmp_body" >> "$OUT"
  else
    head -c 500 "$tmp_body" >> "$OUT"
  fi
  printf "\n" >> "$OUT"
  echo "$tmp_body"
}

: > "$OUT"

for f in \
  frontend/src/components/OverviewPanel.tsx \
  frontend/src/components/SystemDetailsPanel.tsx \
  frontend/src/app/page.tsx \
  backend/app/config.py \
  docker-compose.yml; do
  printf "\n===== FILE: %s =====\n" "$f" >> "$OUT"
  if [[ -f "$f" ]]; then
    cat "$f" >> "$OUT"
  else
    echo "[MISSING]" >> "$OUT"
  fi
done

echo "Querying printer at ${BASE_URL}..."
tmp_cfg="$(fetch_endpoint "/DevMgmt/ConsumableConfigDyn.xml" "CONSUMABLE_CONFIG")"
tmp_before="$(fetch_endpoint "/DevMgmt/ProductUsageDyn.xml" "PRODUCT_USAGE_BEFORE")"
tmp_cdm_pub="$(fetch_endpoint "/cdm/supply/v1/suppliesPublic" "CDM_SUPPLIES_PUBLIC")"
tmp_cdm_priv="$(fetch_endpoint "/cdm/supply/v1/suppliesPrivate" "CDM_SUPPLIES_PRIVATE")"

printf "\nOptional test: print 1 small page using Black & Magenta, then press Enter to capture AFTER usage\n"
read -r -p "(or type 's' and press Enter to skip): " reply

if [[ "${reply,,}" != "s" ]]; then
  tmp_after="$(fetch_endpoint "/DevMgmt/ProductUsageDyn.xml" "PRODUCT_USAGE_AFTER")"
  printf "\n===== DIFF: PRODUCT_USAGE_BEFORE vs AFTER =====\n" >> "$OUT"
  diff -u "$tmp_before" "$tmp_after" >> "$OUT" || true
  rm -f "$tmp_after"
fi

rm -f "$tmp_cfg" "$tmp_before" "$tmp_cdm_pub" "$tmp_cdm_priv"
echo "Done -> saved to ${OUT}"
