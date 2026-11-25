import { describe, expect, it } from 'vitest';
import type { AnalyticsContext } from '../src/analytics/analytics-repository.js';
import { AnalyticsRepository } from '../src/analytics/analytics-repository.js';
import {
  hashVisitor,
  normalizePath,
  normalizeReferrer,
  parseUserAgent,
} from '../src/analytics/visitor.js';
import { ReportsService } from '../src/admin/reports-service.js';
import { openDatabase } from '../src/db/database.js';

const context: AnalyticsContext = {
  visitorHash: 'visitor-1',
  country: 'DE',
  referrer: 'https://example.com',
  browser: 'Chrome',
  os: 'Linux',
  device: 'Desktop',
};

function fixture() {
  const db = openDatabase(':memory:');
  const repository = new AnalyticsRepository(db);
  return { db, repository };
}

describe('visitor analytics helpers', () => {
  it('rotates the visitor hash daily and never exposes the raw inputs', () => {
    const dayOne = hashVisitor(
      '203.0.113.10',
      'test-agent',
      'salt',
      new Date('2026-05-10T12:00:00Z'),
    );
    const sameDay = hashVisitor(
      '203.0.113.10',
      'test-agent',
      'salt',
      new Date('2026-05-10T23:00:00Z'),
    );
    const nextDay = hashVisitor(
      '203.0.113.10',
      'test-agent',
      'salt',
      new Date('2026-05-11T00:01:00Z'),
    );

    expect(dayOne).toBe(sameDay);
    expect(dayOne).not.toBe(nextDay);
    expect(dayOne).not.toContain('203.0.113.10');
    expect(dayOne).toHaveLength(32);
  });

  it('parses browsers, operating systems and devices', () => {
    expect(
      parseUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
      ),
    ).toMatchObject({ browser: 'Chrome', os: 'Windows', device: 'Desktop', bot: false });
    expect(
      parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1'),
    ).toMatchObject({ browser: 'Safari', os: 'iOS', device: 'Mobile', bot: false });
    expect(parseUserAgent('Googlebot/2.1')).toMatchObject({ bot: true });
    expect(parseUserAgent('')).toMatchObject({ bot: true });
  });

  it('normalizes paths and referrers without leaking batch IDs', () => {
    expect(normalizePath('/b/0123456789abcdef0123456789abcdef')).toBe('/b/:id');
    expect(normalizePath('/reports?range=7d')).toBe('/reports');
    expect(normalizeReferrer('https://example.com/some/page?q=secret')).toBe('https://example.com');
    expect(normalizeReferrer(undefined)).toBe('Direct');
    expect(normalizeReferrer('not a url')).toBe('Direct');
  });
});

describe('analytics repository and reports', () => {
  it('aggregates totals, series, formats and error types', () => {
    const { repository } = fixture();
    const created = Date.UTC(2026, 4, 10, 12);

    repository.record({
      ...context,
      type: 'page_view',
      path: '/',
      createdAt: created,
    });
    repository.record({
      ...context,
      type: 'conversion',
      inputFormat: 'heic',
      outputFormat: 'webp',
      inputBytes: 1000,
      outputBytes: 400,
      outputWidth: 100,
      outputHeight: 80,
      durationMs: 120,
      source: 'single',
      createdAt: created,
    });
    repository.record({
      ...context,
      type: 'background_removal',
      backgroundModel: 'isnet-general-use',
      inputFormat: 'heic',
      outputFormat: 'webp',
      durationMs: 120,
      source: 'single',
      createdAt: created,
    });
    repository.record({
      ...context,
      visitorHash: 'visitor-2',
      type: 'error',
      errorCode: 'UNSUPPORTED_FORMAT',
      source: 'single',
      createdAt: created,
    });

    const from = Date.UTC(2026, 4, 10);
    const to = Date.UTC(2026, 4, 11);
    const totals = repository.totals(from, to);
    expect(totals).toMatchObject({
      conversions: 1,
      pageViews: 1,
      uniqueVisitors: 2,
      bytesIn: 1000,
      bytesOut: 400,
      bytesSaved: 600,
      backgroundRemovals: 1,
      errors: 1,
      avgDurationMs: 120,
    });
    expect(repository.timeSeries(from, to)).toEqual([
      { day: '2026-05-10', conversions: 1, visitors: 1, pageViews: 1, errors: 1 },
    ]);
    expect(repository.formatPairs(from, to)).toEqual([
      { inputFormat: 'heic', outputFormat: 'webp', count: 1 },
    ]);
    expect(repository.backgroundModels(from, to)).toEqual([{ key: 'isnet-general-use', count: 1 }]);
    expect(repository.errorTypes(from, to)).toEqual([{ code: 'UNSUPPORTED_FORMAT', count: 1 }]);
  });

  it('stores and reads a batch analytics context', () => {
    const { db, repository } = fixture();
    const batchId = 'a'.repeat(32);
    db.prepare(
      `INSERT INTO batches (id, status, created_at, updated_at, total_files)
       VALUES (?, 'queued', ?, ?, 0)`,
    ).run(batchId, 123, 123);
    repository.saveBatchContext(batchId, context, 123);
    expect(repository.getBatchContext(batchId)).toEqual(context);
    expect(repository.getBatchContext('b'.repeat(32))).toBeUndefined();
  });

  it('deletes old events', () => {
    const { repository } = fixture();
    repository.record({ ...context, type: 'page_view', createdAt: 1000 });
    repository.record({ ...context, type: 'page_view', createdAt: 2000 });
    expect(repository.deleteOlderThan(1500)).toBe(1);
    expect(repository.totals(0, 10_000).pageViews).toBe(1);
  });

  it('builds a dashboard and CSV export', async () => {
    const { repository } = fixture();
    const now = Date.UTC(2026, 4, 10, 12);
    repository.record({
      ...context,
      type: 'conversion',
      inputFormat: 'png',
      outputFormat: 'webp',
      inputBytes: 500,
      outputBytes: 200,
      durationMs: 50,
      source: 'single',
      createdAt: now,
    });
    repository.record({ ...context, type: 'page_view', path: '/', createdAt: now });

    const reports = new ReportsService(repository, '/tmp/does-not-exist-openpic');
    const dashboard = await reports.dashboard({ range: '7d' }, now);
    expect(dashboard.range.label).toBe('Last 7 days');
    expect(dashboard.series).toHaveLength(7);
    expect(dashboard.totals).toMatchObject({
      conversions: 1,
      pageViews: 1,
      uniqueVisitors: 1,
      bytesIn: 500,
      bytesOut: 200,
      bytesSaved: 300,
      errorRate: 0,
    });
    expect(dashboard.topFormatPairs).toEqual([
      { inputFormat: 'png', outputFormat: 'webp', count: 1 },
    ]);

    const csv = await reports.exportCsv({ range: '7d' }, now);
    expect(csv.split('\n')[0]).toBe('date,conversions,visitors,page_views,errors');
    expect(csv).toContain('2026-05-10,1,1,1,0');
  });

  it('validates custom date ranges', async () => {
    const { repository } = fixture();
    const reports = new ReportsService(repository, '/tmp/does-not-exist-openpic');
    await expect(reports.dashboard({ range: 'custom', from: '2026-05-10' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(
      reports.dashboard({ range: 'custom', from: '2026-05-11', to: '2026-05-10' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
