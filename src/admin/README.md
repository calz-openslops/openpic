# admin

Admin session auth and the `/reports` data service.

- `session.ts` — constant-time credential checks and HMAC-signed session tokens.
- `auth.ts` — login, logout, cookie handling and IP lockout after repeated failures.
- `reports-service.ts` — date-range resolution, dashboard aggregates, storage use,
  pending-expiry counts and CSV export.

The session cookie is HttpOnly, SameSite=Strict, and Secure when the request is
HTTPS. Sessions expire after 12 hours. `/reports` data endpoints require a valid
session.
