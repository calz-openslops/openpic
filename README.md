# openpic

Self-hosted image conversion service and API. API-first: the web UI is one
client of the public API.

> **Version: v1.0.0.** Single-image conversion streams directly; multi-file
> batches run asynchronously, persist across restarts, and are retained for
> `RETENTION_HOURS` (configurable from `/admin`) after the last file finishes.
> HEIC/HEIF, camera RAW, animated GIF/WebP, multi-size ICO/ICNS, background
> removal with edge decontamination, presets, API keys with an in-console
> integration builder, privacy-respecting analytics, and the `/admin` console
> are supported.

## Quick start (Docker Compose)

Requirements: Docker Engine with Compose v2 on `linux/amd64`.

### Option 1: Prebuilt images (recommended)

No cloning or compiling required. Pull the official `v1.0.0` images directly from GHCR:

1. Create a folder and move into it:

```bash
mkdir openpic
cd openpic
```

2. Create `docker-compose.yml`:

```bash
nano docker-compose.yml
```

Paste the following into `docker-compose.yml`, then save and exit (`Ctrl+O`, `Enter`, `Ctrl+X`):

```yaml
services:
  bg-remover:
    image: ghcr.io/calz-openslops/openpic-bg-remover:v1.0.0
    restart: unless-stopped
    environment:
      U2NET_HOME: /models
      HOME: /tmp
      XDG_CACHE_HOME: /tmp
      OMP_NUM_THREADS: ${BG_THREADS:-2}
      BG_DEFAULT_MODEL: ${BG_DEFAULT_MODEL:-birefnet-general-lite}
    read_only: true
    tmpfs:
      - /tmp:size=512m,mode=1777
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    mem_limit: ${BG_MEMORY_LIMIT:-8g}
    cpus: ${BG_CPU_LIMIT:-2.0}
    pids_limit: 256
    stop_grace_period: 30s
    healthcheck:
      test:
        [
          'CMD',
          'python',
          '-c',
          "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7000/health', timeout=3)",
        ]
      interval: 30s
      timeout: 5s
      retries: 5
      start_period: 60s

  app:
    image: ghcr.io/calz-openslops/openpic:v1.0.0
    restart: unless-stopped
    depends_on:
      bg-remover:
        condition: service_healthy
    env_file:
      - .env
    environment:
      NODE_ENV: production
      PORT: ${PORT:-3000}
      DATA_DIR: /data
      MAGICK_TEMPORARY_PATH: /tmp
      BG_REMOVER_URL: http://bg-remover:7000
    ports:
      - '${HOST_PORT:-3000}:${PORT:-3000}'
    volumes:
      - openpic-data:/data
    tmpfs:
      - /tmp:size=512m,mode=1777
    read_only: true
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    mem_limit: ${APP_MEMORY_LIMIT:-2g}
    cpus: ${APP_CPU_LIMIT:-2.0}
    pids_limit: 256
    stop_grace_period: 30s
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))",
        ]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s

volumes:
  openpic-data:
    name: openpic-data
```

3. Generate two random secrets (run this twice, once for each secret):

```bash
openssl rand -hex 32
```

4. Create `.env`:

```bash
nano .env
```

Paste the following, replace the password and paste your two generated secrets, then save and exit (`Ctrl+O`, `Enter`, `Ctrl+X`):

```env
ADMIN_USER=admin
ADMIN_PASSWORD=replace-with-a-strong-password
SESSION_SECRET=paste-first-generated-secret-here
HASH_SALT_SECRET=paste-second-generated-secret-here
HOST_PORT=3000
RETENTION_HOURS=24
BG_DEFAULT_MODEL=birefnet-general-lite
# Set TRUST_PROXY=true if running behind Nginx, Caddy, or Cloudflare Tunnel
TRUST_PROXY=false
```

5. Pull the images and start the stack:

```bash
docker compose pull
docker compose up -d
docker compose ps
```

> **Tip:** `openpic-bg-remover` includes all 4 ONNX models baked in (~3.9 GB
> uncompressed). For faster ~1–2s CPU background removal instead of the sharper
> `birefnet-general-lite` model, set `BG_DEFAULT_MODEL=isnet-general-use` in `.env`.

### Option 2: Build from source

```bash
git clone https://github.com/calz-openslops/openpic.git
cd openpic
cp .env.example .env
# Edit .env: set ADMIN_PASSWORD, SESSION_SECRET and HASH_SALT_SECRET.
# Generate secrets with: openssl rand -hex 32

# The first build compiles ImageMagick 7 and downloads ~1.4 GB of models.
docker compose build
docker compose up -d
```

### Open the app

- Web app: <http://localhost:3000/>
- Batch workspace: <http://localhost:3000/batch>
- Admin console: <http://localhost:3000/admin> _(not linked in public navigation)_
- Health check: <http://localhost:3000/health>
- OpenAPI docs: <http://localhost:3000/api/docs>

The container refuses to start in production when `ADMIN_PASSWORD` is empty or
an obvious example value, or when the secrets are shorter than 32 characters.

### Common Docker commands

```bash
docker compose logs -f app          # View app logs
docker compose logs -f bg-remover   # View background-removal logs
docker compose pull && docker compose up -d   # Update prebuilt images
docker compose down                 # Stop services (keeps openpic-data volume)
```

### Use from another Docker app

Attach both containers to the same Docker network and send uploads directly to
`http://app:3000/api/v1/convert` (or rename the service to `openpic` and call
`http://openpic:3000/api/v1/convert`). Open `/admin` → **API & Integration** for
API key management, copy-paste snippets (Docker Compose, Node/TS, PHP/Laravel,
Python, cURL), and a 1-click live API test.

### Convert one image

```bash
curl -f -o converted.webp \
  -F 'file=@photo.png' \
  -F 'format=webp' \
  -F 'quality=82' \
  -F 'longestEdge=1600' \
  http://localhost:3000/api/v1/convert
```

The single-image response is streamed directly. Nothing is persisted.

### Convert a batch

```bash
curl -sS \
  -F 'files=@one.png' \
  -F 'files=@two.jpg' \
  -F 'format=webp' \
  -F 'quality=82' \
  -F 'longestEdge=1600' \
  http://localhost:3000/api/v1/batches
```

The request returns `202 Accepted` with a batch ID and `Location` header. Poll:

```bash
curl -s http://localhost:3000/api/v1/batches/<batchId> | jq
```

Download results:

```bash
# ZIP with every completed file
curl -f -OJ http://localhost:3000/api/v1/batches/<batchId>/download

# One result (`?download=1` forces the attachment disposition)
curl -f -OJ 'http://localhost:3000/api/v1/files/<fileId>?download=1'
```

Batch links are unguessable and shareable: `/b/<batchId>`. The results page
polls every second while files are converting and shows a countdown to expiry.

### Batch options

The batch endpoint accepts the same fields as `/convert`:

| Field                | Values                                                                                  | Default                |
| -------------------- | --------------------------------------------------------------------------------------- | ---------------------- |
| `files`              | One or more image files; required. Detect type from magic bytes.                        | —                      |
| `format`             | `webp`, `avif`, `jpeg`, `png`, `gif`, `tiff`, `bmp`, `ico`, `icns`, `jxl`, `jp2`, `tga` | `webp`                 |
| `quality`            | `1`–`100` (formats with quality support)                                                | `82`                   |
| `lossless`           | `true`/`false` (WebP and AVIF)                                                          | `false`                |
| `width`, `height`    | Pixels, `1`–`50000`                                                                     | auto                   |
| `fit`                | `cover`, `contain`, `inside`, `fill`, `outside`                                         | `inside`               |
| `withoutEnlargement` | `true`/`false`                                                                          | `true`                 |
| `percentage`         | `1`–`1000`                                                                              | —                      |
| `longestEdge`        | Pixels, `1`–`50000`                                                                     | —                      |
| `background`         | Hex color used when flattening JPEG transparency                                        | `#ffffff`              |
| `autoOrient`         | Apply EXIF rotation                                                                     | `true`                 |
| `keepMetadata`       | Preserve EXIF/color profiles                                                            | `false`                |
| `sizes`              | Comma-separated icon sizes for ICO/ICNS, e.g. `16,32,64`                                | `16,32,48,64,128,256`  |
| `removeBackground`   | `true`/`false`; run the background-removal sidecar                                      | `false`                |
| `backgroundMode`     | `transparent`, `solid`, `blur`                                                          | `transparent`          |
| `backgroundModel`    | `u2netp`, `isnet-general-use`, `birefnet-general-lite`, `birefnet-general`              | server default         |
| `alphaMatting`       | `true`/`false`; closed-form alpha matting for fine edges (slower on large images)       | `false`                |
| `preset`             | `store-product`, `web-optimize`, `icon-pack`, `thumbnail`                               | —                      |
| `fileOptions`        | Optional JSON array of per-file overrides, same order as `files`                        | batch settings for all |

Example per-file overrides:

```bash
-F 'fileOptions=[{"format":"png"},{"format":"jpeg","quality":"90"}]'
```

Use only one resize mode: `width`/`height`, `percentage`, or `longestEdge`.

### Background removal

```bash
curl -f -o cutout.png \
  -F 'file=@photo.jpg' \
  -F 'removeBackground=true' \
  -F 'backgroundMode=transparent' \
  -F 'format=png' \
  http://localhost:3000/api/v1/convert
```

- `backgroundMode=transparent` returns an RGBA image.
- `backgroundMode=solid` composites the subject over `background`.
- `backgroundMode=blur` keeps the original scene blurred behind the subject.
- `backgroundModel` selects `u2netp` (fast), `isnet-general-use` (legacy
  standard), `birefnet-general-lite` (default, balanced & sharp) or
  `birefnet-general` (high quality, slower).
- `alphaMatting=true` enables closed-form alpha matting for fine edges such as
  hair or fur (foreground color decontamination runs automatically by default to
  prevent dark edge halos).

The sidecar is CPU-only, loads one model at a time, and runs one removal at a
time by default. `u2netp`, `isnet-general-use` and `birefnet-general-lite` fit
on an 8 GB host. `birefnet-general` is the high-quality option and needs a 16 GB
production host. Models are baked into the sidecar image at build time; nothing
is downloaded at runtime.

If the sidecar is unavailable, conversions that request background removal fail
with `BACKGROUND_UNAVAILABLE` (HTTP 503). Other conversions keep working.
Verification results are in `docs/background-removal.md`.

### Presets

`GET /api/v1/presets` lists the built-in bundles. Apply one by name; explicit
fields override the preset:

```bash
curl -f -o product.webp \
  -F 'file=@product.jpg' \
  -F 'preset=store-product' \
  http://localhost:3000/api/v1/convert
```

| Preset          | Behavior                                               |
| --------------- | ------------------------------------------------------ |
| `store-product` | Remove background, white fill, fit 1200×1200, WebP q88 |
| `web-optimize`  | Auto-orient, strip metadata, max 2000px, WebP q80      |
| `icon-pack`     | Multi-size ICO bundle                                  |
| `thumbnail`     | 400px longest edge, WebP q75                           |

### Analytics and reports

The app records anonymous, server-side events for:

- page views
- conversions (single and batch)
- background removals
- errors

Privacy rules:

- The raw IP address is never stored. Visitor IDs are a daily-rotating SHA-256
  hash of `HASH_SALT_SECRET + UTC date + IP + user agent`.
- Referrers are reduced to their origin; page paths are normalized and batch IDs
  are replaced with `/b/:id`.
- Image contents and filenames are never recorded. Events store only formats,
  dimensions, byte counts and timings.
- Obvious bots and `/health` requests are ignored.
- Country comes from `CF-IPCountry`, then an optional local GeoLite2 `.mmdb`
  (`GEOIP_DB_PATH`), then `Unknown`.
- `X-Forwarded-For` is trusted only when `TRUST_PROXY=true`.

The admin console is at `/admin` (not linked in the public navigation). It is protected by `ADMIN_USER` and
`ADMIN_PASSWORD`; sessions are signed with `SESSION_SECRET`, stored in an
HttpOnly, SameSite=Strict cookie, and expire after 12 hours. Repeated failed
logins lock that IP for 15 minutes.

The dashboard supports today, 7 days, 30 days, all time and custom ranges, then
shows conversions, batches, unique visitors, page views, bytes in/out/saved,
processing time, error rate, format pairs, output formats, countries, referrers,
device/browser split, background-removal usage, top errors, storage use,
files pending expiry, and per-key API usage. From `/admin`, you can also:

- Adjust the auto-delete retention window (1–720 hours, persisted in SQLite) and
  purge all stored batch images immediately.
- Open the **API & Integration** tab to create/revoke hashed API keys
  (`X-API-Key` or `Authorization: Bearer`), toggle whether API endpoints require
  a key, generate copy-paste Docker Compose / Node / PHP / Python / cURL
  snippets, run a 1-click live API test, and open `/api/docs`.

```bash
# Sign in and keep the session cookie.
curl -s -c /tmp/openpic-cookie \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<your-password>"}' \
  http://localhost:3000/api/v1/admin/login

curl -s -b /tmp/openpic-cookie \
  'http://localhost:3000/api/v1/reports?range=7d' | jq

curl -f -b /tmp/openpic-cookie -OJ \
  'http://localhost:3000/api/v1/reports/export.csv?range=7d'

# Update batch retention window to 8 hours (persists across restarts)
curl -s -b /tmp/openpic-cookie -X PATCH \
  -H 'content-type: application/json' \
  -d '{"retentionHours":8}' \
  http://localhost:3000/api/v1/admin/settings | jq

# Purge all stored batch uploads and results immediately
curl -s -b /tmp/openpic-cookie -X POST \
  http://localhost:3000/api/v1/admin/purge | jq
```

To use GeoIP, mount a GeoLite2 City database and set `GEOIP_DB_PATH` to its
path. Without it, country is `Unknown` unless Cloudflare supplies
`CF-IPCountry`. Set `TRUST_PROXY=true` when running behind a trusted reverse
proxy so `Secure` cookies and client IPs work correctly. Verification results
are in `docs/phase5-analytics.md`.

### Formats

| Direction            | Formats                                                     |
| -------------------- | ----------------------------------------------------------- |
| Input (sharp)        | PNG, JPEG, WebP, AVIF, GIF, TIFF, SVG                       |
| Input (ImageMagick)  | HEIC/HEIF, BMP, TGA, ICO, PSD, DDS, PCX, PNM, XPM, JXL, JP2 |
| Input (RAW)          | DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF                      |
| Output (sharp)       | WebP, AVIF, JPEG, PNG, GIF, TIFF                            |
| Output (ImageMagick) | BMP, TGA, JXL, JP2                                          |
| Output (openpic)     | ICO and ICNS multi-size bundles                             |

SVG is sanitized and rasterized; SVG is never returned. JPEG output is flattened
onto the configured background, while formats with alpha preserve transparency.

Wide and RAW inputs are decoded by ImageMagick to an 8-bit sRGB PNG, then run
through the same sharp resize pipeline. Animated GIF and WebP inputs keep every
frame when the output is GIF or WebP. Any other output uses the first frame and
returns an `only-first-frame` warning.

ICO bundles default to `16,32,48,64,128,256` and accept any subset up to 256.
ICNS bundles default to `16,32,64,128,256`; supported sizes are
`16,32,64,128,256,512,1024`. The 48px size is skipped with a warning because
ICNS has no 48px type. Resize controls are ignored for icon output.

### Security policy

`config/policy.xml` is installed at
`/usr/local/etc/ImageMagick-7/policy.xml`. It denies every ImageMagick coder and
then allows only the formats openpic reads or writes. MVG, MSL, PostScript, PDF,
XPS, ephemeral pseudo-coders and URL/HTTP delegates are explicitly blocked.
Resource limits cap memory, map, disk, time, dimensions, area, list length and
threads.

### Smoke test

With the app running:

```bash
npm run smoke
# or point at another port / container:
BASE_URL=http://localhost:3105 SMOKE_CONTAINER=openpic-app-1 npm run smoke
# skip background-removal checks when the sidecar is not running:
BASE_URL=http://localhost:3105 SMOKE_CONTAINER=openpic-app-1 SKIP_BACKGROUND=1 npm run smoke
```

The script converts a generated PNG to every output format, checks dimensions
through ImageMagick (or the app container), verifies lossless WebP, HEIC and DNG
input, animated GIF preservation, ICO/ICNS bundles, background removal and the
`store-product` preset, creates a two-file batch, polls it to completion,
downloads the ZIP, and checks the standard error responses.

For a per-format report:

```bash
BASE_URL=http://localhost:3000 REPORT_FILE=docs/format-matrix.md \
  bash scripts/format-matrix.sh
```

The committed report lives in `docs/format-matrix.md`.

### Verify ImageMagick

The image build already runs this check and fails if a required delegate or
format is missing:

```bash
docker compose exec app /app/scripts/verify-im.sh
```

Expected highlights:

- `ImageMagick 7.1.2-36`
- delegates include `heic`, `jxl`, `raw`, `jp2`, `rsvg`, `webp`, `tiff`, `lcms`
- formats include HEIC/HEIF, AVIF, JXL, DNG/CR2/NEF/ARW/ORF/RW2/RAF, ICO, BMP,
  TGA, PSD, JP2, DDS, PCX, PNM, XPM, PNG, JPEG, WebP, TIFF and GIF
- AVIF, JXL, BMP, TGA, ICO and JP2 encode/decode roundtrips succeed
- HEIC and DNG decode succeed
- the policy blocks MVG, PDF and remote URLs

`ICNS` is not provided by ImageMagick. openpic writes ICO and ICNS bundles itself
using embedded PNG payloads.

### Verify background remover

```bash
docker compose exec bg-remover python -c \
  "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:7000/health').read().decode())"
```

The sidecar unit tests run during its image build. Real model inference is
covered by the smoke test and by the manual checks in `bg-remover/MODELS.md`.

## Persistence and retention

- SQLite (WAL mode) at `DATA_DIR/openpic.sqlite` stores batch and file state.
- Inputs live under `uploads/<batchId>/`; results under `results/<batchId>/`.
- The in-process queue is backed by SQLite. On startup, interrupted
  `processing` files are reset to `queued` and resumed.
- A batch's retention window starts when its last file finishes (successfully
  or not). Files are deleted after `RETENTION_HOURS`; records remain marked
  `expired` so shared links explain what happened.
- Cleanup runs at startup and every `CLEANUP_INTERVAL_MINUTES`.
- File and batch IDs are 128-bit random values; storage paths never use the
  original filename.

## Local development

Node.js 22 is the target runtime (the Docker image pins it). Node 22.12+ is
required by the test runner.

```bash
npm install
npm --prefix web install
npm run dev            # Fastify on :3000
npm run web:dev        # Vite on :5173, proxying /api and /health
```

Quality gates:

```bash
npm run lint
npm run typecheck
npm test
npm run format:check
```

The ImageMagick integration tests are skipped when `magick` is not on `PATH`.
Run them inside the built image:

```bash
docker run --rm -v "$PWD:/app" -w /app \
  -v "$PWD/config/policy.xml:/usr/local/etc/ImageMagick-7/policy.xml:ro" \
  --entrypoint npx openpic:local vitest run tests/imagemagick.test.ts
```

## Configuration

Copy `.env.example` to `.env`. Important variables:

| Variable                             | Default                  | Purpose                                                                    |
| ------------------------------------ | ------------------------ | -------------------------------------------------------------------------- |
| `NODE_ENV`                           | `production` (compose)   | `production` enforces the admin/secret checks                              |
| `LOG_LEVEL`                          | `info`                   | `fatal`, `error`, `warn`, `info`, `debug`, `trace`                         |
| `PORT`                               | `3000`                   | Container listen port                                                      |
| `HOST_PORT`                          | `3000`                   | Host port mapped by compose                                                |
| `DATA_DIR`                           | `/data` (compose)        | Uploads, results and SQLite live here                                      |
| `ADMIN_USER` / `ADMIN_PASSWORD`      | `admin` / empty          | Admin console credentials                                                  |
| `SESSION_SECRET`                     | empty                    | Signs admin sessions; 32+ chars in production                              |
| `HASH_SALT_SECRET`                   | empty                    | Analytics visitor hashing; 32+ chars in production                         |
| `RETENTION_HOURS`                    | `24`                     | Batch result retention                                                     |
| `CLEANUP_INTERVAL_MINUTES`           | `10`                     | Retention sweep interval                                                   |
| `ANALYTICS_RETENTION_DAYS`           | `365`                    | Analytics event retention                                                  |
| `MAX_FILE_SIZE_MB`                   | `50`                     | Per-file upload limit                                                      |
| `MAX_PIXELS_MP`                      | `100`                    | Decompression-bomb and output guard                                        |
| `MAX_FILES_PER_BATCH`                | `30`                     | Batch size limit                                                           |
| `CONVERSION_TIMEOUT_SECONDS`         | `60`                     | Per-conversion timeout                                                     |
| `CONVERSION_CONCURRENCY`             | CPU/2                    | Global conversion slots                                                    |
| `BG_REMOVER_URL`                     | `http://bg-remover:7000` | Internal sidecar URL                                                       |
| `BG_CONCURRENCY`                     | `1`                      | Background-removal slots                                                   |
| `BG_TIMEOUT_SECONDS`                 | `180`                    | Per-removal timeout                                                        |
| `BG_DEFAULT_MODEL`                   | `birefnet-general-lite`  | `u2netp`, `isnet-general-use`, `birefnet-general-lite`, `birefnet-general` |
| `APP_MEMORY_LIMIT` / `APP_CPU_LIMIT` | `2g` / `2.0`             | Compose limits, per machine                                                |
| `BG_MEMORY_LIMIT` / `BG_CPU_LIMIT`   | `8g` / `2.0`             | Sidecar limits; use 16 GB RAM for BiRefNet                                 |
| `BG_THREADS`                         | `2`                      | ONNX Runtime CPU threads                                                   |
| `GEOIP_DB_PATH`                      | empty                    | Optional GeoLite2 City `.mmdb` path                                        |
| `TRUST_PROXY`                        | `false`                  | Trust proxy headers for IP and Secure cookies                              |

## Architecture

```
src/core        format registry, magic detection, resize math, sharp/ImageMagick engines,
                background-removal types and presets
src/storage     StorageDriver + LocalDiskDriver with atomic writes
src/db          SQLite connection, migrations and batch/file repository
src/jobs        conversion queue, background-removal client, batches, recovery, cleanup
src/api         Fastify routes, schemas and error handling
src/admin       admin sessions, reports service and dashboard queries
src/analytics   event recording, visitor hashing, user-agent parsing and geo lookup
web/            Vite + React + TypeScript + Tailwind, built into public/
bg-remover/     Python FastAPI + rembg + ONNX Runtime sidecar, CPU only
scripts/        ImageMagick verification, smoke tests and format matrix
```

The `src/core` modules do not import Fastify and can be embedded as a library.

## ImageMagick base image

Debian and Ubuntu stable ship ImageMagick 6, so the image is built on
`node:22-trixie-slim` (Debian 13, glibc) and compiles ImageMagick 7.1.2-36 from
a pinned source archive. Debian 13 provides the delegates:

- libheif 1.23.6 (HEIC/HEIF, plus AVIF)
- libjxl 0.11.2 (JPEG XL)
- libraw 0.21.4 (DNG, CR2, NEF, ARW, ORF, RW2, RAF, ...)

The build stage also generates a tiny HEIC fixture with x265 and uses it to
prove HEIC decoding in the runtime image. x265 itself is not shipped.

## License

MIT — see [LICENSE](./LICENSE).
