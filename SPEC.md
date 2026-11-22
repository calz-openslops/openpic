# openpic — Image Conversion Engine (Spec)

## 1. Goal
Build **openpic**, a self-hosted image conversion service that runs in Docker on
Ubuntu. It must work as:
1. A **standalone web app** (clean UI, anyone can upload and convert).
2. A **headless HTTP API** that a future "Computer Store System" will call to
   automatically convert images to WebP (and run other pipelines).

Principle: API-first. The web UI is just one client of the public API.
Personal use mainly, but it may be exposed publicly later, so security
and abuse limits are first-class requirements, not afterthoughts.

## 2. Tech stack (fixed, do not change without asking)
- Runtime: Node.js 22 LTS, TypeScript (strict), Fastify, Zod for validation,
  @fastify/swagger for OpenAPI docs at /api/docs
- Image engines (router, see §4): sharp (libvips) + ImageMagick 7
  (built with libheif, libraw, openjpeg, libjxl, librsvg, webp, tiff, lcms2)
  + dcraw/libraw for RAW + Ghostscript/poppler only if PDF input is enabled
- Background removal: separate Python 3.12 sidecar container (FastAPI + rembg
  + onnxruntime, CPU only), reachable only on the internal Docker network
- DB: SQLite via better-sqlite3 (WAL mode), simple SQL migrations
- Queue: in-process p-queue with job state persisted in SQLite (survives restart)
- Frontend: Vite + React + TypeScript + Tailwind, served as static files by Fastify
- Charts: Chart.js
- Scheduler: node-cron
- Tests: Vitest (+ supertest-style tests via Fastify inject); generate test
  images programmatically, do not depend on external downloads
- Deploy: Docker Compose (services: `app`, `bg-remover`), named volume
  `openpic-data` for uploads + SQLite, non-root users, healthchecks,
  CPU/memory limits set in compose

## 3. Architecture (hexagonal / layered)
```
/src
  /core        pure logic, no HTTP: convert(), engine router, format registry,
               pipeline runner, presets. No Fastify imports here.
  /storage     StorageDriver interface + LocalDiskDriver (S3 driver can come later)
  /jobs        queue, job/batch state machine, retention + cleanup
  /api         Fastify routes, auth (API keys), rate limits, schemas
  /admin       /reports routes, session auth, stats queries
  /analytics   event recording, visitor hashing, geo lookup
  /web         (separate Vite app in /web, built into /public)
/bg-remover    Python sidecar
/tests, /scripts, Dockerfile, bg-remover/Dockerfile, docker-compose.yml,
.env.example, README.md
```

`core` must be importable as a library so the future store system could embed it.

## 4. Format support & engine router
Create a **format registry** (single source of truth: extension, mime, magic
bytes, can_read, can_write, engine, notes). The router picks the engine:
- Fast path (sharp): JPEG, PNG, WebP, AVIF, GIF, TIFF, SVG(in, sanitized)
- Wide path (ImageMagick 7): HEIC/HEIF (input only), ICO, ICNS, BMP, TGA, PSD (read),
  JPEG2000, JPEG XL, DDS, PCX, PNM, XPM, and any other format that
  `magick -list format` reports as readable
- RAW path (libraw/dcraw -> then sharp): CR2, CR3, NEF, ARW, DNG, ORF, RW2, RAF, etc.
- Optional (env flag, default off): PDF -> image via Ghostscript

Output formats (target ~15-20): WebP, AVIF, JPEG, PNG, GIF, TIFF, BMP, ICO, ICNS,
JPEG XL, JPEG2000, TGA (verify each actually works at build time; drop and
document any that don't).

Rules:
- Detect real type from **magic bytes**, never trust the extension or client MIME.
- Animated GIF/WebP -> animated WebP/GIF is supported; otherwise warn that
  only the first frame is used.
- ICO/ICNS output: multi-size bundle (default 16,32,48,64,128,256), user-selectable.
- Options: format, quality (1-100), lossless flag (where supported), width, height,
  fit (cover|contain|inside|fill|outside), withoutEnlargement, background color
  (for flattening transparency), rotate/auto-orient (default on), keepMetadata
  (default off, EXIF/GPS stripped by default), sRGB conversion.
- Dimension change: by pixels, by percentage, or by longest edge.
- A `GET /api/v1/formats` endpoint returns the live registry (what is truly
  supported in this build), which the UI uses to populate dropdowns.

## 5. Background removal
- Sidecar endpoint: POST /remove (image in, PNG/mask out), GET /health.
- Models (permissive licenses only): `u2netp` (fast), `isnet-general-use`
  (balanced), `birefnet-general` (high quality). Bake model files into the
  image at build time. Do NOT use BRIA RMBG (non-commercial).
- Output modes: transparent, solid color, blur-background-keep-subject.
- Global concurrency limit (env, default 1) with a queue; timeout per image.
- Core pipeline step `removeBackground` calls the sidecar; if the sidecar is
  down, the job fails cleanly with a clear error (the rest of the app keeps working).

## 6. Pipelines & presets (plugin-ready feature)
A request can include an ordered list of steps, e.g.
`[removeBackground, flatten(#ffffff), resize(1200), toFormat(webp,q80)]`.
Ship built-in presets, selectable by name via API and UI:
- `store-product`: remove bg -> white background -> fit inside 1200x1200 -> WebP q82
- `web-optimize`: auto-orient -> strip metadata -> max 2000px -> WebP q80
- `icon-pack`: -> ICO multi-size
- `thumbnail`: -> 400px longest edge -> WebP q75

## 7. Standalone user features (web UI)
- Drag-and-drop or file picker, single and **batch** (limit via env).
- Per-file options or "apply to all"; target format, quality, resize (px/%),
  background removal toggle + mode, preset dropdown.
- Live progress per file, before/after size and savings %, preview thumbnails.
- Download single result or **ZIP of the whole batch**.
- **Retention:** every batch gets a `last_completed_at`. Files are deleted
  24 hours after the *last* image in that batch finishes. Show the expiry
  countdown in the UI. Cleanup runs every 10 minutes and at startup;
  it deletes files from disk and marks records `expired`.
- Batch URLs use unguessable IDs (>=128-bit random), so only whoever has the link can
  download. Shareable results page: /b/:batchId.
- Friendly error messages per file (unsupported, too large, corrupt, timeout).
- Short privacy note in the footer (what is stored, for how long, analytics are anonymous).

## 8. Public API (for the future Computer Store System)
Base: /api/v1, JSON, OpenAPI docs at /api/docs.
- `POST /convert` — one image in (multipart), converted file out directly
  (synchronous, for small jobs; options via fields or `preset` name)
- `POST /batches` — create batch with many files + options/preset -> returns batchId
- `GET /batches/:id` — status + per-file results
- `GET /batches/:id/download` — ZIP
- `GET /files/:fileId` — single result
- `GET /formats`, `GET /presets`, `GET /health`
- Optional `webhookUrl` on batch creation: POST to it on completion, HMAC-signed,
  with retries (3 attempts, backoff); SSRF-protected (block private/loopback
  IP ranges unless explicitly allowed by env).
- **Auth:** public web UI needs no key (but is strictly rate limited). API keys
  (header `X-API-Key`) unlock higher limits, are created/revoked in the admin
  console, are stored **hashed**, and have per-key usage stats and optional
  per-key limits. Keys marked `internal` skip the public rate limit.
- Consistent error format: `{ error: { code, message, details? } }`.
- Version the API; never break /v1.

## 9. Admin console at `/reports`
- Credentials from `.env`: `ADMIN_USER`, `ADMIN_PASSWORD`. Refuse to start in
  production mode if the password is empty or is the example value.
  Compare in constant time; sign sessions with `SESSION_SECRET`;
  HttpOnly + SameSite=Strict + Secure (when behind https) cookie; login rate limit
  and lockout after repeated failures; logout button.
- Dashboard (date range filter: today / 7d / 30d / all / custom):
  - Totals: conversions, batches, unique visitors, page views, bytes in/out, bytes saved
  - Time series chart: conversions and visitors per day
  - Top format pairs (e.g. HEIC->WebP), top output formats
  - Visitors by country (table + bar chart), top referrers, device/browser split
  - Background-removal usage, average processing time, error rate and top error types
  - API usage per key
  - Current storage used, files pending expiry
- API key management page (create, show once, revoke).
- Export reports as CSV.
- Admin UI uses the same brand palette.

## 10. Analytics (privacy-respecting)
- Server-side event recording (page view, conversion, error, bg-removal), ignore
  obvious bots and health checks.
- Unique visitors = daily-rotating salted hash of IP + user agent. **Never store raw IPs.**
- Country: read `CF-IPCountry` header if present; else GeoLite2 `.mmdb` if the file
  is mounted (optional, documented); else "Unknown". Respect `X-Forwarded-For`
  only when `TRUST_PROXY=true`.
- Never log image contents or filenames in analytics (store only format, sizes, timing).
- Retention of analytics events configurable (default 365 days).

## 11. Security (mandatory)
- Magic-byte detection, allowlist of formats; reject everything else.
- Hardened ImageMagick `policy.xml`: allowlist coders, disable MVG, MSL, URL/HTTP
  delegates, EPHEMERAL, PS/EPS/PDF/XPS unless explicitly enabled, set
  memory/map/disk/time/width/height/area limits.
- Limits (all env-configurable with sane defaults): max file size (default 50 MB),
  max pixels (default 100 MP, guards decompression bombs), files per batch
  (default 30), request timeout per conversion (default 60 s), global concurrent
  conversions (default = CPU count/2), concurrent bg-removals (default 1).
- Rate limiting per IP (public) and per key (API), with `Retry-After` headers.
- SVG input: sanitize / rasterize only, never serve SVG back to browsers raw.
- No filename-based paths: store files under random IDs; sanitize download names.
- Run containers as non-root, read-only root FS where possible, drop capabilities,
  set `no-new-privileges`.
- Security headers (CSP, X-Content-Type-Options, Referrer-Policy, etc.).
- CORS: configurable allowlist for API consumers.

## 12. Environment variables
In addition to the variables named in earlier sections (`ADMIN_USER`,
`ADMIN_PASSWORD`, `SESSION_SECRET`):

- `HASH_SALT_SECRET`
- `TRUST_PROXY`
- all limits in §11
- `RETENTION_HOURS=24`
- `CLEANUP_INTERVAL_MINUTES=10`
- `ENABLE_PDF_INPUT=false`
- `BG_REMOVER_URL`
- `BG_DEFAULT_MODEL`
- `GEOIP_DB_PATH` (optional)
- `TURNSTILE_*` (optional)
- `ALLOW_PRIVATE_WEBHOOKS=false`
- `CORS_ORIGINS`
- `LOG_LEVEL`

## 13. UI / Design
Brand palette (use as CSS variables / Tailwind theme tokens):
- Navy `#131B2B` — dark base / surfaces
- Orange `#FF5722` — accent: primary buttons, progress bars, links, highlights, chart primary
- Off-white `#F5F5F0` — text on dark, light surface

Derive any extra tints/shades from these three only (e.g., lighter navy for cards,
orange hover). Meet WCAG AA contrast (check orange text on navy and white-ish
text on orange; use navy text on orange buttons if needed).
- Default dark theme (navy bg, off-white text), plus a light theme toggle
  (off-white bg, navy text); remember the choice.
- Use the frontend-design skill / aim for a distinctive, polished look, not a
  generic template: a strong typographic hero, one big dropzone, a calm layout,
  Admin (/reports) login + dashboard + keys.
- Subtle motion for progress/completion, a tasteful logo wordmark "openpic"
  (SVG, orange accent dot or aperture motif). Responsive and mobile-friendly.
- Pages: Home (convert), Batch result (/b/:id), API docs link, Privacy,
  Admin (/reports).

## 14. Quality bar & working rules for the agent
- TypeScript strict, ESLint + Prettier, no `any` without justification.
- Write tests for: format detection, each engine path, router decisions, resize
  math, retention/cleanup (use fake timers), API validation, auth, rate limits,
  admin login, analytics hashing. Generate fixture images in code (tiny PNG/JPEG,
  HEIC/ICO/RAW fixtures only if they can be produced offline; otherwise
  mark those tests as integration and document how to run them).
- Verify in the real container: build with `docker compose build`, start it,
  run the smoke script (`scripts/smoke.sh`) that converts sample files through
  the real API and checks outputs with `identify`/`file`.
- Never claim a format works unless a test or smoke check proved it.
- Keep README current: quick start, env reference, API examples (curl),
  Cloudflare Tunnel setup, how to add a new format/engine, how the future store
  system should call the API (with a code example in TS and PHP).
- Small, reviewable commits, one per logical step, message format
  `phase N: summary`.
- If a requirement is impossible or risky, stop and tell me the options instead
  of silently substituting.
- Do not add features outside this spec without asking.

## 15. Phases (build in this order; stop after each phase and wait for my OK)
- **Phase 0 — Scaffold:** repo layout, Dockerfile (multi-stage; ImageMagick 7 with
  all delegates verified via `magick -list format`), compose, env handling, lint,
  test setup, health endpoint, OpenAPI skeleton. Choose a base image where
  ImageMagick 7 + libheif/libjxl/libraw are available, or build from source.
- **Phase 1 — Core + single conversion:** format registry, magic-byte detection,
  sharp path, resize options, `POST /convert`, minimal UI with the brand theme.
- **Phase 2 — Batches & retention:** SQLite schema, queue, batch API, progress
  (SSE or polling), ZIP download, 24h-after-last-completion cleanup, results page.
- **Phase 3 — Wide format support:** ImageMagick + RAW paths, hardened policy.xml,
  ICO/ICNS multi-size, animated handling, format matrix test report.
- **Phase 4 — Background removal:** sidecar, models baked in, pipeline steps,
  presets (`store-product`, etc.), UI controls.
- **Phase 5 — Analytics & /reports:** event recording, hashing, geo, auth,
  dashboard, CSV export.
- **Phase 6 — API keys, webhooks, rate limits, hardening:** keys in admin,
  per-key stats, HMAC webhooks + SSRF guard, limits, security headers,
  Turnstile option, load/abuse tests.
- **Phase 7 — Polish & docs:** UI polish, accessibility pass, README,
  integration examples, backup instructions for the data volume, final
  end-to-end smoke test, tag v1.0.0.

## 16. Definition of done (v1.0.0)
- `docker compose up -d` on a clean Ubuntu VM gives a working app on the configured port.
- Files are deleted 24h after the last image of a batch completes (proven by test).
- /reports is protected, shows real data, CSV export works.
- API keys work and are stored hashed; webhooks fire and are signed.
- Public-exposure hardening items in §11 are all implemented and tested.
- Tests and lint pass; README lets a stranger deploy it in 10 minutes.
- Converting a batch of mixed formats (JPEG, PNG, HEIC, RAW, BMP, TIFF, GIF, SVG, ICO)
  to WebP works from the UI and via curl, with a ZIP download.
- ICO multi-size output works. Background removal works with all 3 models.
- End-to-end smoke test passes; tag v1.0.0.
- Accessibility: keyboard navigable, labelled inputs, reduced-motion respected.
