#!/usr/bin/env bash
set -euo pipefail

MAGICK="${MAGICK_BIN:-magick}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

command -v "$MAGICK" >/dev/null 2>&1 || fail "ImageMagick binary not found: $MAGICK"

version="$("$MAGICK" -version)"
echo "$version"

echo "$version" | grep -Eq 'ImageMagick 7\.' || fail "ImageMagick 7 is required"

for delegate in heic jxl raw jp2 rsvg webp tiff lcms; do
  echo "$version" | grep -Eq "Delegates[^:]*:.*\\b${delegate}\\b" ||
    fail "missing ImageMagick delegate: $delegate"
done

formats="$("$MAGICK" -list format)"
for fmt in \
  HEIC HEIF AVIF JXL DNG CR2 NEF ARW ORF RW2 RAF \
  ICO BMP TGA PSD JP2 DDS PCX PNM XPM \
  PNG JPEG WEBP TIFF GIF; do
  echo "$formats" | grep -Eq "^[[:space:]]*${fmt}\\*?[[:space:]]+[r-][w-][-+][[:space:]]" ||
    fail "missing ImageMagick format: $fmt"
done

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [[ -n "${SAMPLE_PNG:-}" && -f "${SAMPLE_PNG}" ]]; then
  cp "${SAMPLE_PNG}" "$tmp/in.png"
else
  "$MAGICK" -size 64x64 gradient:red-blue "$tmp/in.png"
fi

for ext in avif jxl webp tiff bmp tga ico jp2; do
  "$MAGICK" "$tmp/in.png" "$tmp/out.${ext}"
  "$MAGICK" identify "$tmp/out.${ext}" >/dev/null
  echo "roundtrip ${ext}: ok"
done

"$MAGICK" "$tmp/out.jxl" "$tmp/from-jxl.png"
"$MAGICK" identify "$tmp/from-jxl.png" >/dev/null
echo "decode jxl: ok"

if [[ -n "${HEIC_FIXTURE:-}" && -f "${HEIC_FIXTURE}" ]]; then
  "$MAGICK" "$HEIC_FIXTURE" "$tmp/from-heic.png"
  "$MAGICK" identify "$tmp/from-heic.png" >/dev/null
  echo "decode heic: ok"
else
  echo "decode heic: skipped (set HEIC_FIXTURE to a .heic file)"
fi

if [[ -n "${DNG_FIXTURE:-}" && -f "${DNG_FIXTURE}" ]]; then
  "$MAGICK" "$DNG_FIXTURE" "$tmp/from-dng.png"
  "$MAGICK" identify "$tmp/from-dng.png" >/dev/null
  echo "decode dng: ok"
else
  echo "decode dng: skipped (set DNG_FIXTURE to a .dng file)"
fi

policy_file="${MAGICK_POLICY_FILE:-/usr/local/etc/ImageMagick-7/policy.xml}"
if [[ -f "$policy_file" ]]; then
  cat >"$tmp/evil.mvg" <<'MVG'
push graphic-context
viewbox 0 0 16 16
fill red
rectangle 0,0 16,16
pop graphic-context
MVG

  if "$MAGICK" "mvg:$tmp/evil.mvg" "$tmp/evil.png" >/dev/null 2>&1; then
    fail "ImageMagick policy allowed MVG"
  fi
  if "$MAGICK" "$tmp/in.png" "$tmp/evil.pdf" >/dev/null 2>&1; then
    fail "ImageMagick policy allowed PDF output"
  fi

  url_error="$("$MAGICK" "https://example.com/none.png" "$tmp/evil-url.png" 2>&1 || true)"
  echo "$url_error" | grep -qi 'security policy' ||
    fail "ImageMagick policy did not block the HTTPS delegate"

  echo "policy: MVG, PDF and HTTPS are blocked"
else
  echo "policy: skipped (no policy file)"
fi

echo "ImageMagick verification passed."
