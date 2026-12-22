# admin

Admin session auth, runtime settings, image purge, and the `/admin` console data service.

- `session.ts` — constant-time credential checks and HMAC-signed session tokens.
- `auth.ts` — login, logout, cookie handling and IP lockout after repeated failures.
- `reports-service.ts` — date-range resolution, dashboard aggregates, storage use,
  pending-expiry counts and CSV export.

The session cookie is HttpOnly, SameSite=Strict, and Secure when the request is
HTTPS. Sessions expire after 12 hours. Admin settings, purge, and report
endpoints require a valid session.
