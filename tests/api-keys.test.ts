import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/app.js';
import { makeBatchMultipart, makeMultipart, makePng } from './helpers/images.js';

const ENV = {
  ADMIN_USER: 'admin',
  ADMIN_PASSWORD: 'test-password',
  SESSION_SECRET: 's'.repeat(32),
  HASH_SALT_SECRET: 'h'.repeat(32),
  MAX_FILE_SIZE_MB: '2',
  MAX_PIXELS_MP: '10',
};

const { app, close } = await createTestApp(ENV);

afterAll(close);

function cookieFrom(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') throw new Error('no set-cookie header');
  return first.split(';')[0] ?? '';
}

async function adminCookie(): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/login',
    payload: { username: 'admin', password: 'test-password' },
  });
  expect(res.statusCode).toBe(200);
  return cookieFrom(res);
}

describe('API keys, access control and per-key analytics', () => {
  it('requires admin auth for API key management', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/api-keys' })).statusCode).toBe(
      401,
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/admin/api-keys',
          payload: { label: 'Store' },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('creates keys, authenticates X-API-Key and Bearer, tracks usage, enforces requireApiKey, and revokes', async () => {
    const cookie = await adminCookie();

    // Create a key
    const createdRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/api-keys',
      headers: { cookie },
      payload: { label: 'Store Backend' },
    });
    expect(createdRes.statusCode).toBe(201);
    const created = createdRes.json() as {
      key: { id: string; label: string; keyPrefix: string; requestCount: number };
      secret: string;
    };
    expect(created.secret.startsWith('opk_')).toBe(true);
    expect(created.key.label).toBe('Store Backend');
    expect(created.key.keyPrefix).toBe(created.secret.slice(0, 12));

    // Listing keys must never expose the secret
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/api-keys',
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.body).not.toContain(created.secret);

    // Invalid key is always rejected even when requireApiKey is false
    const badMultipart = makeMultipart({ fields: { format: 'webp' }, file: await makePng(16, 16) });
    const invalidKeyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: {
        'content-type': badMultipart.contentType,
        'x-api-key': 'opk_not_a_real_key',
      },
      payload: badMultipart.body,
    });
    expect(invalidKeyRes.statusCode).toBe(401);
    expect(invalidKeyRes.json()).toMatchObject({ error: { code: 'INVALID_API_KEY' } });

    // Enable requireApiKey
    const lockRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { cookie },
      payload: { requireApiKey: true },
    });
    expect(lockRes.statusCode).toBe(200);
    expect(lockRes.json()).toMatchObject({ requireApiKey: true });

    // Unauthenticated convert & batch creation are blocked
    const m1 = makeMultipart({ fields: { format: 'webp' }, file: await makePng(16, 16) });
    const blockedConvert = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: { 'content-type': m1.contentType },
      payload: m1.body,
    });
    expect(blockedConvert.statusCode).toBe(401);
    expect(blockedConvert.json()).toMatchObject({ error: { code: 'API_KEY_REQUIRED' } });

    const bm = makeBatchMultipart(
      [{ buffer: await makePng(16, 16), filename: 'a.png', mime: 'image/png' }],
      { format: 'webp' },
    );
    const blockedBatch = await app.inject({
      method: 'POST',
      url: '/api/v1/batches',
      headers: { 'content-type': bm.contentType },
      payload: bm.body,
    });
    expect(blockedBatch.statusCode).toBe(401);

    // Valid X-API-Key succeeds (even with curl User-Agent)
    const m2 = makeMultipart({ fields: { format: 'webp' }, file: await makePng(16, 16) });
    const viaHeader = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: {
        'content-type': m2.contentType,
        'x-api-key': created.secret,
        'user-agent': 'curl/8.5.0',
      },
      payload: m2.body,
    });
    expect(viaHeader.statusCode).toBe(200);

    // Valid Authorization: Bearer succeeds
    const m3 = makeMultipart({ fields: { format: 'webp' }, file: await makePng(16, 16) });
    const viaBearer = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: {
        'content-type': m3.contentType,
        authorization: `Bearer ${created.secret}`,
        'user-agent': 'python-requests/2.32.0',
      },
      payload: m3.body,
    });
    expect(viaBearer.statusCode).toBe(200);

    // Admin session cookie also allowed for in-console testing
    const m4 = makeMultipart({ fields: { format: 'webp' }, file: await makePng(16, 16) });
    const viaAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: { 'content-type': m4.contentType, cookie },
      payload: m4.body,
    });
    expect(viaAdmin.statusCode).toBe(200);

    // Per-key usage shows up in both /admin/api-keys and /reports
    const afterList = (
      await app.inject({ method: 'GET', url: '/api/v1/admin/api-keys', headers: { cookie } })
    ).json() as { keys: Array<{ id: string; requestCount: number; lastUsedAt: string | null }> };
    const stored = afterList.keys.find((entry) => entry.id === created.key.id);
    expect(stored?.requestCount).toBe(2);
    expect(stored?.lastUsedAt).not.toBeNull();

    const report = (
      await app.inject({ method: 'GET', url: '/api/v1/reports?range=today', headers: { cookie } })
    ).json() as { apiKeys: Array<{ id: string; label: string; requests: number }> };
    expect(report.apiKeys).toContainEqual({
      id: created.key.id,
      label: 'Store Backend',
      requests: 2,
    });

    // Revoking immediately invalidates the key
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/api-keys/${created.key.id}`,
      headers: { cookie },
    });
    expect(revokeRes.statusCode).toBe(200);

    const m5 = makeMultipart({ fields: { format: 'webp' }, file: await makePng(16, 16) });
    const revokedCall = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: { 'content-type': m5.contentType, 'x-api-key': created.secret },
      payload: m5.body,
    });
    expect(revokedCall.statusCode).toBe(401);
    expect(revokedCall.json()).toMatchObject({ error: { code: 'INVALID_API_KEY' } });
  });
});
