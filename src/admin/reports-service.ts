import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AnalyticsRepository } from '../analytics/analytics-repository.js';
import type { TimeSeriesRow } from '../analytics/analytics-repository.js';
import { AppError } from '../core/errors.js';

export const REPORT_RANGES = ['today', '7d', '30d', 'all', 'custom'] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

export interface ReportFilters {
  readonly range: ReportRange;
  readonly from?: string;
  readonly to?: string;
}

interface ResolvedRange {
  readonly from: number;
  readonly to: number;
  readonly label: string;
  readonly range: ReportRange;
}

export interface DashboardReport {
  readonly range: {
    readonly key: ReportRange;
    readonly from: string;
    readonly to: string;
    readonly label: string;
  };
  readonly totals: {
    readonly conversions: number;
    readonly batches: number;
    readonly uniqueVisitors: number;
    readonly pageViews: number;
    readonly bytesIn: number;
    readonly bytesOut: number;
    readonly bytesSaved: number;
    readonly backgroundRemovals: number;
    readonly errors: number;
    readonly avgDurationMs: number;
    readonly errorRate: number;
  };
  readonly series: readonly TimeSeriesRow[];
  readonly topFormatPairs: ReadonlyArray<{
    inputFormat: string;
    outputFormat: string;
    count: number;
  }>;
  readonly topOutputFormats: ReadonlyArray<{ format: string; count: number }>;
  readonly countries: ReadonlyArray<{ country: string; visitors: number }>;
  readonly referrers: ReadonlyArray<{ referrer: string; views: number }>;
  readonly devices: ReadonlyArray<{ device: string; browser: string; visitors: number }>;
  readonly backgroundModels: ReadonlyArray<{ model: string; count: number }>;
  readonly errorTypes: ReadonlyArray<{ code: string; count: number }>;
  readonly storage: {
    readonly usedBytes: number;
    readonly pendingExpiryFiles: number;
    readonly pendingExpiryBytes: number;
  };
  /**
   * Populated in Phase 6 when API keys exist. Kept in the response now so the
   * dashboard contract does not change later.
   */
  readonly apiKeys: ReadonlyArray<{ id: string; label: string; requests: number }>;
}

function utcDayStart(value: Date): number {
  return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
}

function parseDay(value: string, label: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new AppError('VALIDATION_ERROR', `${label} must use YYYY-MM-DD`, 400);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = Date.UTC(year, month - 1, day);
  const check = new Date(timestamp);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new AppError('VALIDATION_ERROR', `${label} is not a valid date`, 400);
  }
  return timestamp;
}

function resolveRange(filters: ReportFilters, now = Date.now()): ResolvedRange {
  const today = utcDayStart(new Date(now));

  switch (filters.range) {
    case 'today':
      return { from: today, to: now, label: 'Today', range: filters.range };
    case '7d':
      return { from: today - 6 * 86_400_000, to: now, label: 'Last 7 days', range: filters.range };
    case '30d':
      return {
        from: today - 29 * 86_400_000,
        to: now,
        label: 'Last 30 days',
        range: filters.range,
      };
    case 'all':
      return { from: 0, to: now, label: 'All time', range: filters.range };
    case 'custom': {
      if (!filters.from || !filters.to) {
        throw new AppError('VALIDATION_ERROR', 'Custom ranges require from and to dates', 400);
      }
      const from = parseDay(filters.from, 'from');
      const to = parseDay(filters.to, 'to') + 86_400_000 - 1;
      if (from > to) {
        throw new AppError('VALIDATION_ERROR', 'The from date must be before the to date', 400);
      }
      return { from, to, label: `${filters.from} to ${filters.to}`, range: filters.range };
    }
  }
}

function dayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function fillSeries(rows: readonly TimeSeriesRow[], range: ResolvedRange): TimeSeriesRow[] {
  if (rows.length === 0 && range.range === 'all') return [];

  const byDay = new Map(rows.map((row) => [row.day, row]));
  const start =
    range.range === 'all'
      ? rows[0]
        ? parseDay(rows[0].day, 'from')
        : range.from
      : utcDayStart(new Date(range.from));
  const end = utcDayStart(new Date(range.to));
  const cappedStart = Math.max(start, end - 365 * 86_400_000);
  const series: TimeSeriesRow[] = [];

  for (let day = cappedStart; day <= end; day += 86_400_000) {
    const key = dayKey(day);
    series.push(
      byDay.get(key) ?? {
        day: key,
        conversions: 0,
        visitors: 0,
        pageViews: 0,
        errors: 0,
      },
    );
  }

  return series;
}

async function directorySize(path: string): Promise<number> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const fullPath = join(path, entry.name);
      if (entry.isDirectory()) total += await directorySize(fullPath);
      else if (entry.isFile()) total += (await stat(fullPath)).size;
    }
    return total;
  } catch {
    return 0;
  }
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export class ReportsService {
  constructor(
    private readonly repository: AnalyticsRepository,
    private readonly dataDir: string,
  ) {}

  async dashboard(filters: ReportFilters, now = Date.now()): Promise<DashboardReport> {
    const range = resolveRange(filters, now);
    const totals = this.repository.totals(range.from, range.to);
    const series = fillSeries(this.repository.timeSeries(range.from, range.to), range);
    const pending = this.repository.pendingExpiry(now);
    const errors = totals.errors;
    const requests = totals.conversions + errors;
    const errorRate = requests === 0 ? 0 : Math.round((errors / requests) * 10_000) / 100;

    return {
      range: {
        key: range.range,
        from: new Date(range.from).toISOString(),
        to: new Date(range.to).toISOString(),
        label: range.label,
      },
      totals: {
        conversions: totals.conversions,
        batches: this.repository.batchCount(range.from, range.to),
        uniqueVisitors: totals.uniqueVisitors,
        pageViews: totals.pageViews,
        bytesIn: totals.bytesIn,
        bytesOut: totals.bytesOut,
        bytesSaved: totals.bytesSaved,
        backgroundRemovals: totals.backgroundRemovals,
        errors,
        avgDurationMs: Math.round(totals.avgDurationMs),
        errorRate,
      },
      series,
      topFormatPairs: this.repository.formatPairs(range.from, range.to),
      topOutputFormats: this.repository
        .outputFormats(range.from, range.to)
        .map((row) => ({ format: row.key, count: row.count })),
      countries: this.repository.countries(range.from, range.to),
      referrers: this.repository.referrers(range.from, range.to),
      devices: this.repository.deviceBrowsers(range.from, range.to),
      backgroundModels: this.repository
        .backgroundModels(range.from, range.to)
        .map((row) => ({ model: row.key, count: row.count })),
      errorTypes: this.repository.errorTypes(range.from, range.to),
      storage: {
        usedBytes: await directorySize(this.dataDir),
        pendingExpiryFiles: pending.files,
        pendingExpiryBytes: pending.bytes,
      },
      apiKeys: this.repository.apiKeyUsage(range.from, range.to),
    };
  }

  async exportCsv(filters: ReportFilters, now = Date.now()): Promise<string> {
    const range = resolveRange(filters, now);
    const series = fillSeries(this.repository.timeSeries(range.from, range.to), range);
    const lines = ['date,conversions,visitors,page_views,errors'];
    for (const row of series) {
      lines.push(
        [
          csvCell(row.day),
          csvCell(row.conversions),
          csvCell(row.visitors),
          csvCell(row.pageViews),
          csvCell(row.errors),
        ].join(','),
      );
    }
    return `${lines.join('\n')}\n`;
  }
}
