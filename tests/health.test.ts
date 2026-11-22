import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';

const config = parseEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const app = await buildApp(config);

afterAll(async () => {
  await app.close();
});

describe('health', () => {
  it('GET /health returns ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ok',
      service: 'openpic',
      version: expect.any(String),
    });
  });

  it('GET /api/v1/health returns ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', service: 'openpic' });
  });
});

describe('openapi', () => {
  it('serves the OpenAPI document', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/docs/json' });
    expect(response.statusCode).toBe(200);
    const document = response.json() as { openapi: string; info: { title: string } };
    expect(document.openapi).toMatch(/^3\./);
    expect(document.info.title).toBe('openpic API');
  });

  it('serves the Swagger UI', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/docs/' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
  });
});

describe('error format', () => {
  it('returns the standard error shape for unknown API routes', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
  });
});
