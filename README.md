# openpic

Self-hosted image conversion service and API. API-first: the web UI is one
client of the public API.

> **Status: Phase 0 (scaffold).** The container, health endpoint, OpenAPI
> skeleton and ImageMagick 7 build are in place. Image conversion itself lands
> in Phase 1.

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

- Web shell: <http://localhost:3000/>
- Health: <http://localhost:3000/health>
- API docs: <http://localhost:3000/api/docs>

The container refuses to start in production when `ADMIN_PASSWORD` is empty or
an obvious example value, or when the secrets are too short. This is intentional.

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
| `MAX_PIXELS_MP`                      | `100`                  | Decompression-bomb guard                           |
| `MAX_FILES_PER_BATCH`                | `30`                   | Batch size limit                                   |
| `CONVERSION_TIMEOUT_SECONDS`         | `60`                   | Per-conversion timeout                             |
| `CONVERSION_CONCURRENCY`             | CPU/2                  | Global conversion slots                            |
| `BG_CONCURRENCY`                     | `1`                    | Background-removal slots                           |
| `BG_DEFAULT_MODEL`                   | `isnet-general-use`    | `u2netp`, `isnet-general-use`, `birefnet-general`  |
| `APP_MEMORY_LIMIT` / `APP_CPU_LIMIT` | `2g` / `2.0`           | Compose limits, per machine                        |

## Architecture

```
src/core        pure conversion logic (no Fastify imports)
src/storage     StorageDriver + LocalDiskDriver
src/jobs        queue, batch state machine, retention
src/api         Fastify routes, auth, schemas
src/admin       /reports routes, sessions, stats
src/analytics   event recording, hashing, geo
web/            Vite + React + TypeScript + Tailwind, built into public/
bg-remover/     Python sidecar (Phase 4)
scripts/        verification and smoke scripts
```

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

Phase 0 scaffold → Phase 1 core + single conversion → Phase 2 batches and
retention → Phase 3 wide formats → Phase 4 background removal → Phase 5
analytics and `/reports` → Phase 6 keys, webhooks and hardening → Phase 7 polish
and docs. See `SPEC.md`.
