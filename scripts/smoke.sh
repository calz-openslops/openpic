#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

ok() {
  echo "ok: $*"
}

have() {
  command -v "$1" >/dev/null 2>&1
}

have curl || fail "curl is required"
have base64 || fail "base64 is required"

# A 64x48 RGBA PNG generated in code; no external download is needed.
printf '%s' 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAYAAAChS3wfAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlElEQVRogeXOMQEAIAzAsGqZKezgnMnIwZE/vTP3Z+mAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgJYOaOmAlg5o6YCWDmjpgLa47qFa44wSjwAAAABJRU5ErkJggg==' |
  base64 -d >"$TMP_DIR/input.png"

identify_file() {
  local file="$1"
  shift

  if have magick; then
    magick identify "$@" "$file"
  elif have identify; then
    identify "$@" "$file"
  elif have docker && (cd "$SCRIPT_DIR" && docker compose ps --status running app >/dev/null 2>&1); then
    (cd "$SCRIPT_DIR" && docker compose exec -T app magick identify "$@" - <"$file")
  else
    return 127
  fi
}

echo "Checking ${BASE_URL} ..."
curl -fsS "${BASE_URL}/health" | grep -q '"status":"ok"' || fail "health endpoint is not ok"
ok "health"

formats="$(curl -fsS "${BASE_URL}/api/v1/formats")"
echo "$formats" | grep -q '"id":"webp"' || fail "formats endpoint does not list WebP"
echo "$formats" | grep -q '"maxFileSizeBytes"' || fail "formats endpoint is missing limits"
ok "formats registry"

curl -fsS "${BASE_URL}/api/docs/json" | grep -q '"/api/v1/convert"' ||
  fail "OpenAPI document does not include /api/v1/convert"
ok "OpenAPI conversion path"

convert_ok() {
  local format="$1"
  local mime="$2"
  shift 2
  local out="$TMP_DIR/out.${format}"
  local headers="$TMP_DIR/headers.${format}"
  local status

  status="$(
    curl -sS -D "$headers" -o "$out" -w '%{http_code}' \
      -F "file=@${TMP_DIR}/input.png;type=image/png" \
      -F "format=${format}" \
      -F "longestEdge=32" \
      "$@" \
      "${BASE_URL}/api/v1/convert"
  )"

  [ "$status" = "200" ] || {
    cat "$headers" >&2
    cat "$out" >&2
    fail "${format} conversion returned HTTP ${status}"
  }
  grep -qi "^content-type: ${mime}" "$headers" || fail "${format} returned the wrong Content-Type"
  [ -s "$out" ] || fail "${format} output is empty"

  local dimensions
  dimensions="$(identify_file "$out" -format '%w %h')" ||
    fail "could not inspect ${format} output (install ImageMagick or run through Docker)"
  [ "$dimensions" = "32 24" ] || fail "${format} output dimensions were '${dimensions}', expected 32 24"
  ok "${format} conversion (32x24)"
}

convert_ok webp image/webp
convert_ok avif image/avif
convert_ok jpeg image/jpeg
convert_ok png image/png
convert_ok gif image/gif
convert_ok tiff image/tiff

convert_ok webp image/webp -F lossless=true
ok "lossless WebP conversion"

printf 'this is not an image\n' >"$TMP_DIR/not-an-image.txt"
status="$(
  curl -sS -o "$TMP_DIR/unsupported.json" -w '%{http_code}' \
    -F "file=@${TMP_DIR}/not-an-image.txt;type=text/plain" \
    -F "format=webp" \
    "${BASE_URL}/api/v1/convert"
)"
[ "$status" = "415" ] || fail "unsupported input returned HTTP ${status}, expected 415"
grep -q 'UNSUPPORTED_FORMAT' "$TMP_DIR/unsupported.json" ||
  fail "unsupported input did not use the standard error code"
ok "unsupported input is rejected"

status="$(
  curl -sS -o "$TMP_DIR/missing.json" -w '%{http_code}' \
    -F "format=webp" \
    "${BASE_URL}/api/v1/convert"
)"
[ "$status" = "400" ] || fail "missing file returned HTTP ${status}, expected 400"
ok "missing file is rejected"

echo "Smoke test passed."
