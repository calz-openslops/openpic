# analytics

Privacy-respecting event recording, visitor hashing, user-agent parsing, optional
GeoLite2 country lookup, and aggregate queries.

- `visitor.ts` — daily-rotating visitor hash, referrer/path normalization, UA parsing.
- `geo.ts` — `CF-IPCountry` header first, optional GeoLite2 `.mmdb`, then `Unknown`.
- `analytics-service.ts` — request context and event recording for page views,
  conversions, background removals and errors.
- `analytics-repository.ts` — SQLite storage and dashboard aggregates.

Raw IP addresses, image contents and filenames are never stored. Events retain
formats, dimensions, byte counts, timing and parsed browser/OS/device only.
