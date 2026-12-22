import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/app.js';
import { makeBatchMultipart, makeMultipart, makePng } from './helpers/images.js';

const ADMIN_ENV = {
  ADMIN_USER: 'admin',
  ADMIN_PASSWORD: 'test-password',
  SESSION_SECRET: 's'.repeat(32),
  HASH_SALT_SECRET: 'h'.repeat(32),
  MAX_FILE_SIZE_MB: '2',
  MAX_PIXELS_MP: '10',
};

const { app, close } = await createTestApp(ADMIN_ENV);

afterAll(close);

function cookieFrom(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') throw new Error('no set-cookie header');
  return first.split(';')[0] ?? '';
}

async function login(username = 'admin', password = 'test-password') {
  return app.inject({
    method: 'POST',
    url: '/api/v1/admin/login',
    headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0' },
    payload: { username, password },
  });
}

async function convert(
  fields: Record<string, string>,
  file: Buffer,
  headers: Record<string, string> = {},
) {
  const multipart = makeMultipart({ fields, file, filename: 'photo.png' });
  return app.inject({
    method: 'POST',
    url: '/api/v1/convert',
    headers: {
      'content-type': multipart.contentType,
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0',
      ...headers,
    },
    payload: multipart.body,
  });
}

describe('admin auth and reports', () => {
  it('requires admin authentication for reports', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/reports?range=7d' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('logs in, exposes the session, and logs out', async () => {
    const response = await login();
    expect(response.statusCode).toBe(200);
    const cookie = cookieFrom(response);
    expect(cookie).toContain('openpic_admin=');
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    const session = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/session',
      headers: { cookie },
    });
    expect(session.json()).toEqual({ authenticated: true });

    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/logout',
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(200);
  });

  it('rejects a wrong password', async () => {
    const response = await login('admin', 'wrong-password');
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('records page views, conversions and errors, then serves the dashboard and CSV', async () => {
    const auth = await login();
    const cookie = cookieFrom(auth);

    const pageView = await app.inject({
      method: 'GET',
      url: '/',
      headers: {
        accept: 'text/html',
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0',
      },
    });
    expect([200, 404]).toContain(pageView.statusCode);

    const adminView = await app.inject({
      method: 'GET',
      url: '/admin',
      headers: {
        accept: 'text/html',
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0',
      },
    });
    expect([200, 404]).toContain(adminView.statusCode);

    const conversion = await convert({ format: 'webp', longestEdge: '16' }, await makePng(32, 24));
    expect(conversion.statusCode).toBe(200);

    const failure = await convert({ format: 'webp' }, Buffer.from('not an image'));
    expect(failure.statusCode).toBe(415);

    const dashboard = await app.inject({
      method: 'GET',
      url: '/api/v1/reports?range=today',
      headers: { cookie },
    });
    expect(dashboard.statusCode).toBe(200);
    const body = dashboard.json() as {
      totals: {
        conversions: number;
        pageViews: number;
        uniqueVisitors: number;
        errors: number;
      };
      topFormatPairs: Array<{ inputFormat: string; outputFormat: string; count: number }>;
      errorTypes: Array<{ code: string; count: number }>;
    };
    expect(body.totals.conversions).toBe(1);
    expect(body.totals.pageViews).toBe(1);
    expect(body.totals.uniqueVisitors).toBeGreaterThanOrEqual(1);
    expect(body.totals.errors).toBe(1);
    expect(body.topFormatPairs).toContainEqual({
      inputFormat: 'png',
      outputFormat: 'webp',
      count: 1,
    });
    expect(body.errorTypes).toContainEqual({ code: 'UNSUPPORTED_FORMAT', count: 1 });

    const csv = await app.inject({
      method: 'GET',
      url: '/api/v1/reports/export.csv?range=today',
      headers: { cookie },
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\n')[0]).toBe('date,conversions,visitors,page_views,errors');
  });

  it('protects admin settings and purge endpoints', async () => {
    const getRes = await app.inject({ method: 'GET', url: '/api/v1/admin/settings' });
    expect(getRes.statusCode).toBe(401);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      payload: { retentionHours: 8 },
    });
    expect(patchRes.statusCode).toBe(401);

    const purgeRes = await app.inject({ method: 'POST', url: '/api/v1/admin/purge' });
    expect(purgeRes.statusCode).toBe(401);
  });

  it('updates retention hours and purges stored batch images via admin API', async () => {
    const auth = await login();
    const cookie = cookieFrom(auth);

    const initial = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/settings',
      headers: { cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({ retentionHours: 24, defaultRetentionHours: 24 });

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { cookie },
      payload: { retentionHours: 0 },
    });
    expect(invalid.statusCode).toBe(400);

    const updated = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { cookie },
      payload: { retentionHours: 8 },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ retentionHours: 8, defaultRetentionHours: 24 });

    // Create a real batch and wait for it to finish.
    const multipart = makeBatchMultipart(
      [{ buffer: await makePng(32, 32), filename: 'sample.png', mime: 'image/png' }],
      { format: 'webp' },
    );
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/batches',
      headers: { 'content-type': multipart.contentType },
      payload: multipart.body,
    });
    expect(created.statusCode).toBe(202);
    const batchId = (created.json() as { id: string }).id;

    let expiresInSeconds: number | null = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const poll = await app.inject({ method: 'GET', url: `/api/v1/batches/${batchId}` });
      const view = poll.json() as { status: string; expiresInSeconds: number | null };
      if (view.status === 'completed') {
        expiresInSeconds = view.expiresInSeconds;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(expiresInSeconds).not.toBeNull();
    expect(expiresInSeconds!).toBeGreaterThan(7 * 3600);
    expect(expiresInSeconds!).toBeLessThanOrEqual(8 * 3600);

    // Purge all stored images now.
    const purged = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/purge',
      headers: { cookie },
    });
    expect(purged.statusCode).toBe(200);
    const summary = purged.json() as {
      purgedBatches: number;
      purgedFiles: number;
      freedBytes: number;
    };
    expect(summary.purgedBatches).toBeGreaterThanOrEqual(1);
    expect(summary.purgedFiles).toBeGreaterThanOrEqual(1);
    expect(summary.freedBytes).toBeGreaterThan(0);

    const download = await app.inject({
      method: 'GET',
      url: `/api/v1/batches/${batchId}/download`,
    });
    expect(download.statusCode).toBe(410);
    expect(download.json()).toMatchObject({ error: { code: 'BATCH_EXPIRED' } });
  });
});

describe('admin login lockout', () => {
  it('locks an IP after five failed attempts', async () => {
    const { app: lockedApp, close: closeLocked } = await createTestApp(ADMIN_ENV);
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await lockedApp.inject({
          method: 'POST',
          url: '/api/v1/admin/login',
          headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0' },
          payload: { username: 'admin', password: 'wrong' },
        });
        expect(response.statusCode).toBe(401);
      }

      const locked = await lockedApp.inject({
        method: 'POST',
        url: '/api/v1/admin/login',
        headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0' },
        payload: { username: 'admin', password: 'test-password' },
      });
      expect(locked.statusCode).toBe(429);
      expect(locked.json()).toMatchObject({ error: { code: 'ADMIN_LOCKED' } });
    } finally {
      await closeLocked();
    }
  });
});
