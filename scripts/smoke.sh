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
  local coder="${IDENTIFY_CODER:-}"

  if have magick; then
    if [ -n "$coder" ]; then
      magick identify "$@" "${coder}:${file}"
    else
      magick identify "$@" "$file"
    fi
  elif have identify; then
    identify "$@" "$file"
  elif have docker && [ -n "${SMOKE_CONTAINER:-}" ]; then
    if [ -n "$coder" ]; then
      docker exec -i "$SMOKE_CONTAINER" magick identify "$@" "${coder}:-" <"$file"
    else
      docker exec -i "$SMOKE_CONTAINER" magick identify "$@" - <"$file"
    fi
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
echo "$formats" | grep -q '"id":"heic"' || fail "formats endpoint does not list HEIC input"
echo "$formats" | grep -q '"id":"dng"' || fail "formats endpoint does not list DNG input"
echo "$formats" | grep -q '"id":"ico"' || fail "formats endpoint does not list ICO output"
echo "$formats" | grep -q '"id":"icns"' || fail "formats endpoint does not list ICNS output"
ok "formats registry"

curl -fsS "${BASE_URL}/api/docs/json" | grep -q '"/api/v1/convert"' ||
  fail "OpenAPI document does not include /api/v1/convert"
ok "OpenAPI conversion path"

status="$(
  curl -sS -o "$TMP_DIR/reports-unauth.json" -w '%{http_code}' \
    "${BASE_URL}/api/v1/reports?range=7d"
)"
[ "$status" = "401" ] || fail "unauthenticated reports returned HTTP ${status}, expected 401"
ok "reports require admin login"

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
  if [ "$format" = "tga" ]; then
    dimensions="$(IDENTIFY_CODER=TGA identify_file "$out" -format '%w %h')"
  else
    dimensions="$(identify_file "$out" -format '%w %h')"
  fi || fail "could not inspect ${format} output (install ImageMagick or run through Docker)"
  [ "$dimensions" = "32 24" ] || fail "${format} output dimensions were '${dimensions}', expected 32 24"
  ok "${format} conversion (32x24)"
}

convert_ok webp image/webp
convert_ok avif image/avif
convert_ok jpeg image/jpeg
convert_ok png image/png
convert_ok gif image/gif
convert_ok tiff image/tiff
convert_ok bmp image/bmp
convert_ok tga image/x-tga
convert_ok jxl image/jxl
convert_ok jp2 image/jp2

convert_ok webp image/webp -F lossless=true
ok "lossless WebP conversion"

convert_source() {
  local label="$1"
  local source="$2"
  local source_mime="$3"
  local format="$4"
  local mime="$5"
  local expected="$6"
  shift 6
  local out="$TMP_DIR/${label}.${format}"
  local headers="$TMP_DIR/headers.${label}"
  local status

  status="$(
    curl -sS -D "$headers" -o "$out" -w '%{http_code}' \
      -F "file=@${source};type=${source_mime}" \
      -F "format=${format}" \
      "$@" \
      "${BASE_URL}/api/v1/convert"
  )"

  [ "$status" = "200" ] || {
    cat "$headers" >&2
    cat "$out" >&2
    fail "${label} conversion returned HTTP ${status}"
  }
  grep -qi "^content-type: ${mime}" "$headers" || fail "${label} returned the wrong Content-Type"
  [ -s "$out" ] || fail "${label} output is empty"

  local dimensions
  dimensions="$(identify_file "$out" -format '%w %h')" ||
    fail "could not inspect ${label} output"
  [ "$dimensions" = "$expected" ] ||
    fail "${label} output dimensions were '${dimensions}', expected ${expected}"
  ok "${label} conversion (${expected})"
}

convert_source heic "$SCRIPT_DIR/scripts/fixtures/sample.heic" image/heic webp image/webp "32 32" \
  -F longestEdge=32
convert_source dng "$SCRIPT_DIR/scripts/fixtures/sample.dng" image/x-adobe-dng jpeg image/jpeg "32 32" \
  -F longestEdge=32

# Animated GIF -> WebP must keep every frame.
status="$(
  curl -sS -o "$TMP_DIR/animated.webp" -w '%{http_code}' \
    -F "file=@${SCRIPT_DIR}/scripts/fixtures/animated.gif;type=image/gif" \
    -F "format=webp" \
    "${BASE_URL}/api/v1/convert"
)"
[ "$status" = "200" ] || fail "animated GIF conversion returned HTTP ${status}"
frames="$(identify_file "$TMP_DIR/animated.webp" -format '%n\n' | wc -l)"
[ "$frames" = "3" ] || fail "animated WebP has ${frames} frames, expected 3"
ok "animated GIF to WebP keeps 3 frames"

# ICO and ICNS are openpic-built bundles; check their magic bytes and entry count.
convert_bundle() {
  local format="$1"
  local mime="$2"
  local magic="$3"
  local bytes="$4"
  local out="$TMP_DIR/bundle.${format}"
  local headers="$TMP_DIR/headers.bundle.${format}"
  local status

  status="$(
    curl -sS -D "$headers" -o "$out" -w '%{http_code}' \
      -F "file=@${TMP_DIR}/input.png;type=image/png" \
      -F "format=${format}" \
      -F "sizes=16,32,48,64" \
      "${BASE_URL}/api/v1/convert"
  )"

  [ "$status" = "200" ] || {
    cat "$headers" >&2
    cat "$out" >&2
    fail "${format} conversion returned HTTP ${status}"
  }
  grep -qi "^content-type: ${mime}" "$headers" || fail "${format} returned the wrong Content-Type"
  local hex
  hex="$(od -An -tx1 -N"${bytes}" "$out" | tr -d ' \n')"
  [ "$hex" = "$magic" ] || fail "${format} magic bytes were ${hex}, expected ${magic}"
  ok "${format} bundle conversion"
}

convert_bundle ico image/x-icon 000001000400 6
convert_bundle icns image/icns 69636e73 4

# Background removal. Set SKIP_BACKGROUND=1 when running the smoke test without
# the sidecar (for example against an app-only container).
if [ "${SKIP_BACKGROUND:-0}" = "1" ]; then
  echo "background removal: skipped (SKIP_BACKGROUND=1)"
else
  background_ok() {
    local label="$1"
    local expected="$2"
    shift 2
    local out="$TMP_DIR/${label}.png"
    local headers="$TMP_DIR/headers.${label}"
    local status

    status="$(
      curl -sS -D "$headers" -o "$out" -w '%{http_code}' \
        -F "file=@${TMP_DIR}/input.png;type=image/png" \
        -F "format=png" \
        -F "removeBackground=true" \
        "$@" \
        "${BASE_URL}/api/v1/convert"
    )"

    [ "$status" = "200" ] || {
      cat "$headers" >&2
      cat "$out" >&2
      fail "${label} background removal returned HTTP ${status}"
    }

    if [ "$expected" = "alpha" ]; then
      local channels
      channels="$(identify_file "$out" -format '%[channels]')" ||
        fail "could not inspect ${label} background output"
      case "$channels" in
        *a*) ;;
        *) fail "${label} background output has no alpha channel (${channels})" ;;
      esac
    else
      local opaque
      opaque="$(identify_file "$out" -format '%[opaque]' | tr '[:upper:]' '[:lower:]')" ||
        fail "could not inspect ${label} background output"
      [ "$opaque" = "true" ] ||
        fail "${label} background output opaque=${opaque}, expected true"
    fi
    ok "${label} background removal"
  }

  background_ok bg-transparent alpha -F 'backgroundMode=transparent' -F 'backgroundModel=u2netp'
  background_ok bg-solid opaque -F 'backgroundMode=solid' -F 'background=#112233' -F 'backgroundModel=u2netp'
  background_ok bg-blur opaque -F 'backgroundMode=blur' -F 'backgroundModel=u2netp'

  preset_status="$(
    curl -sS -D "$TMP_DIR/headers.preset" -o "$TMP_DIR/preset.webp" -w '%{http_code}' \
      -F "file=@${TMP_DIR}/input.png;type=image/png" \
      -F 'preset=store-product' \
      "${BASE_URL}/api/v1/convert"
  )"
  [ "$preset_status" = "200" ] || fail "store-product preset returned HTTP ${preset_status}"
  grep -qi '^content-type: image/webp' "$TMP_DIR/headers.preset" ||
    fail "store-product preset did not return WebP"
  ok "store-product preset"
fi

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

batch_json="$(
  curl -fsS \
    -F "files=@${TMP_DIR}/input.png;type=image/png" \
    -F "files=@${TMP_DIR}/input.png;type=image/png" \
    -F "format=webp" \
    -F "longestEdge=32" \
    "${BASE_URL}/api/v1/batches"
)"
batch_id="$(echo "$batch_json" | grep -o '"id":"[a-f0-9]*"' | head -1 | cut -d'"' -f4)"
[ -n "$batch_id" ] || fail "batch creation did not return an id"

batch_status=""
batch_completed=""
for _ in $(seq 1 60); do
  batch_view="$(curl -fsS "${BASE_URL}/api/v1/batches/${batch_id}")"
  batch_status="$(echo "$batch_view" | grep -o '"status":"[a-z]*"' | head -1 | cut -d'"' -f4)"
  batch_completed="$(echo "$batch_view" | grep -o '"completedFiles":[0-9]*' | head -1 | cut -d: -f2)"
  case "$batch_status" in
    completed | partial | failed | expired) break ;;
  esac
  sleep 0.5
done

[ "$batch_status" = "completed" ] || fail "batch finished with status '${batch_status}'"
[ "$batch_completed" = "2" ] || fail "batch completed ${batch_completed:-0} of 2 files"
ok "batch conversion (2 files)"

status="$(curl -sS -o "$TMP_DIR/batch.zip" -w '%{http_code}' "${BASE_URL}/api/v1/batches/${batch_id}/download")"
[ "$status" = "200" ] || fail "batch ZIP returned HTTP ${status}, expected 200"
[ "$(head -c 2 "$TMP_DIR/batch.zip")" = "PK" ] || fail "batch ZIP does not start with PK"
ok "batch ZIP download"

curl -fsS "${BASE_URL}/b/${batch_id}" | grep -q 'openpic' ||
  fail "batch results page did not serve the SPA"
ok "batch results page"

echo "Smoke test passed."
