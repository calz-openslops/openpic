import type { Db } from './database.js';

export const MIN_RETENTION_HOURS = 1;
export const MAX_RETENTION_HOURS = 720;

const RETENTION_HOURS_KEY = 'retention_hours';
const REQUIRE_API_KEY = 'require_api_key';

export class SettingsRepository {
  constructor(private readonly db: Db) {}

  get(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value;
  }

  set(key: string, value: string, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, now);
  }

  getRetentionHours(fallback: number): number {
    const raw = this.get(RETENTION_HOURS_KEY);
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < MIN_RETENTION_HOURS || parsed > MAX_RETENTION_HOURS) {
      return fallback;
    }
    return parsed;
  }

  setRetentionHours(hours: number, now = Date.now()): number {
    const clamped = Math.min(MAX_RETENTION_HOURS, Math.max(MIN_RETENTION_HOURS, Math.round(hours)));
    this.set(RETENTION_HOURS_KEY, String(clamped), now);
    return clamped;
  }

  getRequireApiKey(fallback = false): boolean {
    const raw = this.get(REQUIRE_API_KEY);
    if (raw === undefined) return fallback;
    return raw === 'true';
  }

  setRequireApiKey(required: boolean, now = Date.now()): boolean {
    this.set(REQUIRE_API_KEY, required ? 'true' : 'false', now);
    return required;
  }
}
