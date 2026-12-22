import type { Db } from '../db/database.js';

export type AnalyticsEventType = 'page_view' | 'conversion' | 'error' | 'background_removal';

export interface AnalyticsContext {
  readonly visitorHash: string;
  readonly country: string;
  readonly referrer: string;
  readonly browser: string;
  readonly os: string;
  readonly device: string;
  readonly apiKeyId?: string | null;
}

export interface RecordEventInput extends AnalyticsContext {
  readonly type: AnalyticsEventType;
  readonly path?: string;
  readonly inputFormat?: string;
  readonly outputFormat?: string;
  readonly inputBytes?: number;
  readonly outputBytes?: number;
  readonly outputWidth?: number;
  readonly outputHeight?: number;
  readonly durationMs?: number;
  readonly backgroundModel?: string;
  readonly errorCode?: string;
  readonly source?: string;
  readonly createdAt?: number;
}

export interface TotalsRow {
  readonly conversions: number;
  readonly pageViews: number;
  readonly uniqueVisitors: number;
  readonly bytesIn: number;
  readonly bytesOut: number;
  readonly bytesSaved: number;
  readonly backgroundRemovals: number;
  readonly errors: number;
  readonly avgDurationMs: number;
}

export interface TimeSeriesRow {
  readonly day: string;
  readonly conversions: number;
  readonly visitors: number;
  readonly pageViews: number;
  readonly errors: number;
}

export interface FormatPairRow {
  readonly inputFormat: string;
  readonly outputFormat: string;
  readonly count: number;
}

export interface CountRow {
  readonly key: string;
  readonly count: number;
}

export interface CountryRow {
  readonly country: string;
  readonly visitors: number;
}

export interface ReferrerRow {
  readonly referrer: string;
  readonly views: number;
}

export interface DeviceBrowserRow {
  readonly device: string;
  readonly browser: string;
  readonly visitors: number;
}

export interface ErrorTypeRow {
  readonly code: string;
  readonly count: number;
}

export interface ApiKeyUsageRow {
  readonly id: string;
  readonly label: string;
  readonly requests: number;
}

export class AnalyticsRepository {
  constructor(private readonly db: Db) {}

  record(input: RecordEventInput): void {
    this.db
      .prepare(
        `INSERT INTO analytics_events (
          type, visitor_hash, country, referrer, browser, os, device, path,
          input_format, output_format, input_bytes, output_bytes,
          output_width, output_height, duration_ms, background_model,
          error_code, source, api_key_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.type,
        input.visitorHash,
        input.country,
        input.referrer,
        input.browser,
        input.os,
        input.device,
        input.path ?? null,
        input.inputFormat ?? null,
        input.outputFormat ?? null,
        input.inputBytes ?? null,
        input.outputBytes ?? null,
        input.outputWidth ?? null,
        input.outputHeight ?? null,
        input.durationMs ?? null,
        input.backgroundModel ?? null,
        input.errorCode ?? null,
        input.source ?? null,
        input.apiKeyId ?? null,
        input.createdAt ?? Date.now(),
      );
  }

  saveBatchContext(batchId: string, context: AnalyticsContext, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO batch_analytics_contexts (
          batch_id, visitor_hash, country, referrer, browser, os, device, api_key_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        batchId,
        context.visitorHash,
        context.country,
        context.referrer,
        context.browser,
        context.os,
        context.device,
        context.apiKeyId ?? null,
        now,
      );
  }

  getBatchContext(batchId: string): AnalyticsContext | undefined {
    const row = this.db
      .prepare(
        `SELECT visitor_hash, country, referrer, browser, os, device, api_key_id
         FROM batch_analytics_contexts WHERE batch_id = ?`,
      )
      .get(batchId) as
      | {
          visitor_hash: string;
          country: string;
          referrer: string;
          browser: string;
          os: string;
          device: string;
          api_key_id: string | null;
        }
      | undefined;

    if (!row) return undefined;
    return {
      visitorHash: row.visitor_hash,
      country: row.country,
      referrer: row.referrer,
      browser: row.browser,
      os: row.os,
      device: row.device,
      ...(row.api_key_id ? { apiKeyId: row.api_key_id } : {}),
    };
  }

  deleteOlderThan(cutoff: number): number {
    return this.db.prepare('DELETE FROM analytics_events WHERE created_at < ?').run(cutoff).changes;
  }

  totals(from: number, to: number): TotalsRow {
    const row = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type = 'conversion' THEN 1 ELSE 0 END), 0) AS conversions,
          COALESCE(SUM(CASE WHEN type = 'page_view' THEN 1 ELSE 0 END), 0) AS pageViews,
          COUNT(DISTINCT visitor_hash) AS uniqueVisitors,
          COALESCE(SUM(CASE WHEN type = 'conversion' THEN input_bytes ELSE 0 END), 0) AS bytesIn,
          COALESCE(SUM(CASE WHEN type = 'conversion' THEN output_bytes ELSE 0 END), 0) AS bytesOut,
          COALESCE(SUM(CASE WHEN type = 'conversion' THEN COALESCE(input_bytes, 0) - COALESCE(output_bytes, 0) ELSE 0 END), 0) AS bytesSaved,
          COALESCE(SUM(CASE WHEN type = 'background_removal' THEN 1 ELSE 0 END), 0) AS backgroundRemovals,
          COALESCE(SUM(CASE WHEN type = 'error' THEN 1 ELSE 0 END), 0) AS errors,
          COALESCE(AVG(CASE WHEN type = 'conversion' THEN duration_ms END), 0) AS avgDurationMs
         FROM analytics_events
         WHERE created_at BETWEEN ? AND ?`,
      )
      .get(from, to) as TotalsRow;

    return {
      conversions: Number(row.conversions),
      pageViews: Number(row.pageViews),
      uniqueVisitors: Number(row.uniqueVisitors),
      bytesIn: Number(row.bytesIn),
      bytesOut: Number(row.bytesOut),
      bytesSaved: Number(row.bytesSaved),
      backgroundRemovals: Number(row.backgroundRemovals),
      errors: Number(row.errors),
      avgDurationMs: Number(row.avgDurationMs),
    };
  }

  timeSeries(from: number, to: number): TimeSeriesRow[] {
    return this.db
      .prepare(
        `SELECT
          strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
          COALESCE(SUM(CASE WHEN type = 'conversion' THEN 1 ELSE 0 END), 0) AS conversions,
          COUNT(DISTINCT CASE WHEN type = 'page_view' THEN visitor_hash END) AS visitors,
          COALESCE(SUM(CASE WHEN type = 'page_view' THEN 1 ELSE 0 END), 0) AS pageViews,
          COALESCE(SUM(CASE WHEN type = 'error' THEN 1 ELSE 0 END), 0) AS errors
         FROM analytics_events
         WHERE created_at BETWEEN ? AND ?
         GROUP BY day
         ORDER BY day`,
      )
      .all(from, to) as TimeSeriesRow[];
  }

  formatPairs(from: number, to: number, limit = 8): FormatPairRow[] {
    return this.db
      .prepare(
        `SELECT input_format AS inputFormat, output_format AS outputFormat, COUNT(*) AS count
         FROM analytics_events
         WHERE type = 'conversion' AND created_at BETWEEN ? AND ?
         GROUP BY input_format, output_format
         ORDER BY count DESC
         LIMIT ?`,
      )
      .all(from, to, limit) as FormatPairRow[];
  }

  outputFormats(from: number, to: number, limit = 8): CountRow[] {
    return this.db
      .prepare(
        `SELECT output_format AS key, COUNT(*) AS count
         FROM analytics_events
         WHERE type = 'conversion' AND created_at BETWEEN ? AND ?
         GROUP BY output_format
         ORDER BY count DESC
         LIMIT ?`,
      )
      .all(from, to, limit) as CountRow[];
  }

  countries(from: number, to: number, limit = 20): CountryRow[] {
    return this.db
      .prepare(
        `SELECT country, COUNT(DISTINCT visitor_hash) AS visitors
         FROM analytics_events
         WHERE created_at BETWEEN ? AND ?
         GROUP BY country
         ORDER BY visitors DESC
         LIMIT ?`,
      )
      .all(from, to, limit) as CountryRow[];
  }

  referrers(from: number, to: number, limit = 10): ReferrerRow[] {
    return this.db
      .prepare(
        `SELECT COALESCE(referrer, 'Direct') AS referrer, COUNT(*) AS views
         FROM analytics_events
         WHERE type = 'page_view' AND created_at BETWEEN ? AND ?
         GROUP BY referrer
         ORDER BY views DESC
         LIMIT ?`,
      )
      .all(from, to, limit) as ReferrerRow[];
  }

  deviceBrowsers(from: number, to: number): DeviceBrowserRow[] {
    return this.db
      .prepare(
        `SELECT device, browser, COUNT(DISTINCT visitor_hash) AS visitors
         FROM analytics_events
         WHERE type = 'page_view' AND created_at BETWEEN ? AND ?
         GROUP BY device, browser
         ORDER BY visitors DESC`,
      )
      .all(from, to) as DeviceBrowserRow[];
  }

  backgroundModels(from: number, to: number): CountRow[] {
    return this.db
      .prepare(
        `SELECT COALESCE(background_model, 'unknown') AS key, COUNT(*) AS count
         FROM analytics_events
         WHERE type = 'background_removal' AND created_at BETWEEN ? AND ?
         GROUP BY background_model
         ORDER BY count DESC`,
      )
      .all(from, to) as CountRow[];
  }

  errorTypes(from: number, to: number, limit = 10): ErrorTypeRow[] {
    return this.db
      .prepare(
        `SELECT COALESCE(error_code, 'UNKNOWN') AS code, COUNT(*) AS count
         FROM analytics_events
         WHERE type = 'error' AND created_at BETWEEN ? AND ?
         GROUP BY error_code
         ORDER BY count DESC
         LIMIT ?`,
      )
      .all(from, to, limit) as ErrorTypeRow[];
  }

  apiKeyUsage(from: number, to: number, limit = 20): ApiKeyUsageRow[] {
    return this.db
      .prepare(
        `SELECT e.api_key_id AS id, COALESCE(k.label, 'Deleted key') AS label, COUNT(*) AS requests
         FROM analytics_events e
         LEFT JOIN api_keys k ON k.id = e.api_key_id
         WHERE e.api_key_id IS NOT NULL
           AND e.type IN ('conversion', 'error')
           AND e.created_at BETWEEN ? AND ?
         GROUP BY e.api_key_id
         ORDER BY requests DESC
         LIMIT ?`,
      )
      .all(from, to, limit) as ApiKeyUsageRow[];
  }

  batchCount(from: number, to: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM batches WHERE created_at BETWEEN ? AND ?')
      .get(from, to) as { count: number };
    return Number(row.count);
  }

  pendingExpiry(now: number): { files: number; bytes: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS files, COALESCE(SUM(f.output_bytes), 0) AS bytes
         FROM files f
         JOIN batches b ON b.id = f.batch_id
         WHERE f.status = 'completed'
           AND b.status != 'expired'
           AND (b.expires_at IS NULL OR b.expires_at > ?)`,
      )
      .get(now) as { files: number; bytes: number };
    return { files: Number(row.files), bytes: Number(row.bytes) };
  }
}
