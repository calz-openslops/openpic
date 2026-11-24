# openpic

Self-hosted image conversion service and API. API-first: the web UI is one
client of the public API.

> **Status: Phase 1 (core + single conversion).** The sharp fast path, magic-byte
> detection, resize options, `POST /api/v1/convert`, `GET /api/v1/formats`, and
> the themed single-file UI are implemented. Batches, wide-format ImageMagick
> paths, background removal and analytics land in later phases.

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
- Health: <http://localhost:3000/health>
- API docs: <http://localhost:3000/api/docs>

The container refuses to start in production when `ADMIN_PASSWORD` is empty or
an obvious example value, or when the secrets are too short. This is intentional.

### Convert from the API

```bash
curl -f -o converted.webp \
  -F 'file=@photo.png' \
  -F 'format=webp' \
  -F 'quality=82' \
  -F 'longestEdge=1600' \
  http://localhost:3000/api/v1/convert
```

The response is the converted image bytes, streamed directly. Nothing is
persisted. Useful response headers:

- `X-Openpic-Input-Format` / `X-Openpic-Output-Format`
- `X-Openpic-Input-Bytes` / `X-Openpic-Output-Bytes`
- `X-Openpic-Output-Width` / `X-Openpic-Output-Height`
- `X-Openpic-Duration-Ms`
- `X-Openpic-Warning` when only the first frame of an animated image was used

List the live registry and limits:

```bash
curl -s http://localhost:3000/api/v1/formats | jq
```

`POST /api/v1/convert` accepts these multipart fields:

| Field                | Values                                                    | Default   |
| -------------------- | --------------------------------------------------------- | --------- |
| `file`               | Image bytes; required. Type is detected from magic bytes. | —         |
| `format`             | `webp`, `avif`, `jpeg`, `png`, `gif`, `tiff`              | `webp`    |
| `quality`            | `1`–`100` (formats with quality support)                  | `82`      |
| `lossless`           | `true`/`false` (WebP and AVIF)                            | `false`   |
| `width`, `height`    | Pixels, `1`–`50000`                                       | auto      |
| `fit`                | `cover`, `contain`, `inside`, `fill`, `outside`           | `inside`  |
| `withoutEnlargement` | `true`/`false`                                            | `true`    |
| `percentage`         | `1`–`1000`                                                | —         |
| `longestEdge`        | Pixels, `1`–`50000`                                       | —         |
| `background`         | Hex color used when flattening JPEG transparency          | `#ffffff` |
| `autoOrient`         | Apply EXIF rotation                                       | `true`    |
| `keepMetadata`       | Preserve EXIF/color profiles                              | `false`   |

Use only one resize mode: `width`/`height`, `percentage`, or `longestEdge`.

### Phase 1 formats

| Direction           | Formats                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| Input (sharp)       | PNG, JPEG, WebP, AVIF, GIF, TIFF, SVG                                                  |
| Output (sharp)      | WebP, AVIF, JPEG, PNG, GIF, TIFF                                                       |
| Deferred to Phase 3 | HEIC/HEIF, RAW, ICO/ICNS, BMP, TGA, PSD, JP2, JXL, DDS, PCX, PNM, XPM, animated output |

SVG is sanitized and rasterized; SVG is never returned. JPEG output is flattened
onto the configured background, while formats with alpha preserve transparency.

### Smoke test

With the app running:

```bash
npm run smoke
# or point at another port:
BASE_URL=http://localhost:3105 npm run smoke
```

The script converts a generated PNG to every Phase 1 output format, checks the
dimensions through ImageMagick (or the app container), verifies lossless WebP,
and checks the standard error responses.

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
src/storage     StorageDriver + LocalDiskDriver (Phase 2)
src/jobs        conversion queue; batches and retention in Phase 2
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

Phase 0 scaffold → **Phase 1 core + single conversion** → Phase 2 batches and
retention → Phase 3 wide formats → Phase 4 background removal → Phase 5
analytics and `/reports` → Phase 6 keys, webhooks and hardening → Phase 7 polish
and docs. See `SPEC.md`.
