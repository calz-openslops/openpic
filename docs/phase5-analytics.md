# Phase 5 analytics verification

Verified against the composed app with the real SQLite volume and admin
credentials from `.env`.

## Event recording

- Page view request with a browser user agent was recorded.
- A successful PNG → WebP conversion was recorded.
- A background-removal conversion recorded both a conversion and a
  `background_removal` event with model `u2netp`.
- An unsupported upload recorded an `UNSUPPORTED_FORMAT` error event.
- A two-file batch recorded two conversion events using the batch's stored
  analytics context.

Observed dashboard totals after the checks:

```json
{
  "conversions": 5,
  "batches": 2,
  "uniqueVisitors": 2,
  "pageViews": 3,
  "bytesIn": 2505,
  "bytesOut": 1090,
  "bytesSaved": 1415,
  "backgroundRemovals": 1,
  "errors": 1,
  "avgDurationMs": 1267,
  "errorRate": 16.67
}
```

Top format pair: `PNG → WEBP`. Device split: Desktop / Chrome. Country was
`Unknown` because no GeoIP database or Cloudflare header was available.

## Admin console

- `GET /api/v1/reports` without a session returns HTTP 401.
- Login returns an HttpOnly, SameSite=Strict session cookie.
- Logout clears the cookie.
- Five failed logins lock the IP for 15 minutes; the next attempt returns
  HTTP 429.
- The dashboard returned the expected totals, series, format pairs, devices,
  background models and error types.
- CSV export returned `text/csv` with the daily header and rows.
- `/reports` serves the SPA and `/api/v1/reports` remains protected.

## Privacy

- The raw IP is not stored; visitor IDs are daily-rotating hashes.
- Referrers are reduced to their origin.
- Batch IDs are normalized to `/b/:id`.
- Image contents and filenames are not recorded.
- Bots and health checks are skipped.

API-key usage is intentionally empty until Phase 6 implements keys.
