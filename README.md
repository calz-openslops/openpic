# openpic

Self-hosted image conversion service and API. API-first: the web UI is one
client of the public API.

> **Status: Phase 2 (batches & retention).** Single-image conversion streams
> directly; multi-file batches run asynchronously, persist across restarts, and
> are retained for `RETENTION_HOURS` after the last file finishes. HEIC/HEIF
> input and the wider ImageMagick format set land in Phase 3.

## Quick start

Requirements: Docker with Compose v2 on `linux/amd64` (the image compiles
ImageMagick from source and is only tested on that architecture).

```bash
cp .env.example .env
# Edit .env: set ADMIN_PASSWORD, SESSION_SECRET and HASH_SALT_SECRET.
# Generate secrets with: openssl rand -hex 32

docker compose build
docker compose up -d
```

Then open:

- Web app: <http://localhost:3000/>
- Batch workspace: <http://localhost:3000/batch>
- Health: <http://localhost:3000/health>
- API docs: <http://localhost:3000/api/docs>

The container refuses to start in production when `ADMIN_PASSWORD` is empty or
an obvious example value, or when the secrets are too short. This is intentional.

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

| Field                | Values                                                           | Default                |
| -------------------- | ---------------------------------------------------------------- | ---------------------- |
| `files`              | One or more image files; required. Detect type from magic bytes. | —                      |
| `format`             | `webp`, `avif`, `jpeg`, `png`, `gif`, `tiff`                     | `webp`                 |
| `quality`            | `1`–`100` (formats with quality support)                         | `82`                   |
| `lossless`           | `true`/`false` (WebP and AVIF)                                   | `false`                |
| `width`, `height`    | Pixels, `1`–`50000`                                              | auto                   |
| `fit`                | `cover`, `contain`, `inside`, `fill`, `outside`                  | `inside`               |
| `withoutEnlargement` | `true`/`false`                                                   | `true`                 |
| `percentage`         | `1`–`1000`                                                       | —                      |
| `longestEdge`        | Pixels, `1`–`50000`                                              | —                      |
| `background`         | Hex color used when flattening JPEG transparency                 | `#ffffff`              |
| `autoOrient`         | Apply EXIF rotation                                              | `true`                 |
| `keepMetadata`       | Preserve EXIF/color profiles                                     | `false`                |
| `fileOptions`        | Optional JSON array of per-file overrides, same order as `files` | batch settings for all |

Example per-file overrides:

```bash
-F 'fileOptions=[{"format":"png"},{"format":"jpeg","quality":"90"}]'
```

Use only one resize mode: `width`/`height`, `percentage`, or `longestEdge`.

### Phase 1/2 formats

| Direction           | Formats                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| Input (sharp)       | PNG, JPEG, WebP, AVIF, GIF, TIFF, SVG                                                  |
| Output (sharp)      | WebP, AVIF, JPEG, PNG, GIF, TIFF                                                       |
| Deferred to Phase 3 | HEIC/HEIF, RAW, ICO/ICNS, BMP, TGA, PSD, JP2, JXL, DDS, PCX, PNM, XPM, animated output |

SVG is sanitized and rasterized; SVG is never returned. JPEG output is flattened
onto the configured background, while formats with alpha preserve transparency.
Animated GIF/WebP inputs currently use the first frame.

### Smoke test

With the app running:

```bash
npm run smoke
# or point at another port:
BASE_URL=http://localhost:3105 npm run smoke
```

The script converts a generated PNG to every Phase 1 output format, checks the
dimensions through ImageMagick (or the app container), verifies lossless WebP,
creates a two-file batch, polls it to completion, downloads the ZIP, and checks
the standard error responses.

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
- AVIF and JXL encode/decode and HEIC decode roundtrips succeed

`ICNS` is not provided by ImageMagick. It is implemented by openpic itself in
Phase 3.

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

## Configuration

Copy `.env.example` to `.env`. Important variables:

| Variable                             | Default                | Purpose                                            |
| ------------------------------------ | ---------------------- | -------------------------------------------------- |
| `NODE_ENV`                           | `production` (compose) | `production` enforces the admin/secret checks      |
| `LOG_LEVEL`                          | `info`                 | `fatal`, `error`, `warn`, `info`, `debug`, `trace` |
| `PORT`                               | `3000`                 | Container listen port                              |
| `HOST_PORT`                          | `3000`                 | Host port mapped by compose                        |
| `DATA_DIR`                           | `/data` (compose)      | Uploads, results and SQLite live here              |
| `ADMIN_USER` / `ADMIN_PASSWORD`      | `admin` / empty        | Admin console credentials                          |
| `SESSION_SECRET`                     | empty                  | Signs admin sessions; 32+ chars in production      |
| `HASH_SALT_SECRET`                   | empty                  | Analytics visitor hashing; 32+ chars in production |
| `RETENTION_HOURS`                    | `24`                   | Batch result retention                             |
| `CLEANUP_INTERVAL_MINUTES`           | `10`                   | Retention sweep interval                           |
| `MAX_FILE_SIZE_MB`                   | `50`                   | Per-file upload limit                              |
| `MAX_PIXELS_MP`                      | `100`                  | Decompression-bomb and output guard                |
| `MAX_FILES_PER_BATCH`                | `30`                   | Batch size limit                                   |
| `CONVERSION_TIMEOUT_SECONDS`         | `60`                   | Per-conversion timeout                             |
| `CONVERSION_CONCURRENCY`             | CPU/2                  | Global conversion slots                            |
| `BG_CONCURRENCY`                     | `1`                    | Background-removal slots                           |
| `BG_DEFAULT_MODEL`                   | `isnet-general-use`    | `u2netp`, `isnet-general-use`, `birefnet-general`  |
| `APP_MEMORY_LIMIT` / `APP_CPU_LIMIT` | `2g` / `2.0`           | Compose limits, per machine                        |

## Architecture

```
src/core        format registry, magic detection, resize math, sharp conversion
src/storage     StorageDriver + LocalDiskDriver with atomic writes
src/db          SQLite connection, migrations and batch/file repository
src/jobs        conversion queue, batch service, recovery, retention cleanup
src/api         Fastify routes, schemas and error handling
src/admin       /reports routes, sessions, stats (Phase 5)
src/analytics   event recording, hashing, geo (Phase 5)
web/            Vite + React + TypeScript + Tailwind, built into public/
bg-remover/     Python sidecar (Phase 4)
scripts/        ImageMagick verification and API smoke tests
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

## Roadmap

Phase 0 scaffold → Phase 1 core + single conversion → **Phase 2 batches and
retention** → Phase 3 wide formats → Phase 4 background removal → Phase 5
analytics and `/reports` → Phase 6 keys, webhooks and hardening → Phase 7 polish
and docs. See `SPEC.md`.
