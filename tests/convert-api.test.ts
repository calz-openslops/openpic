import { afterAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { makeMultipart, makePng } from './helpers/images.js';

const config = parseEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  MAX_FILE_SIZE_MB: '1',
  MAX_PIXELS_MP: '1',
  CONVERSION_TIMEOUT_SECONDS: '5',
});

const app = await buildApp(config);

afterAll(async () => {
  await app.close();
});

async function convert(
  fields: Record<string, string | number | boolean>,
  file?: Buffer,
  filename = 'sample.png',
  mime = 'image/png',
) {
  const multipart = makeMultipart({ fields, file, filename, mime });
  return app.inject({
    method: 'POST',
    url: '/api/v1/convert',
    headers: { 'content-type': multipart.contentType },
    payload: multipart.body,
  });
}

describe('GET /api/v1/formats', () => {
  it('returns the live input/output registry and limits', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/formats' });
    expect(response.statusCode).toBe(200);

    const body = response.json() as {
      input: Array<{ id: string }>;
      output: Array<{ id: string }>;
      limits: { maxFileSizeBytes: number; maxPixels: number };
    };

    expect(body.input.map((format) => format.id)).toContain('png');
    expect(body.output.map((format) => format.id)).toEqual([
      'webp',
      'avif',
      'jpeg',
      'png',
      'gif',
      'tiff',
    ]);
    expect(body.limits.maxFileSizeBytes).toBe(1024 * 1024);
    expect(body.limits.maxPixels).toBe(1_000_000);
  });
});

describe('POST /api/v1/convert', () => {
  it('converts a PNG and returns image bytes with metadata headers', async () => {
    const response = await convert(
      { format: 'webp', quality: '80', longestEdge: '16' },
      await makePng(32, 24),
      'My Photo.png',
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.headers['content-disposition']).toContain('My-Photo.webp');
    expect(response.headers['x-openpic-input-format']).toBe('png');
    expect(response.headers['x-openpic-output-format']).toBe('webp');
    expect(response.headers['x-openpic-output-width']).toBe('16');
    expect(response.headers['x-openpic-output-height']).toBe('12');
    expect(response.headers['cache-control']).toBe('no-store');

    const metadata = await sharp(response.rawPayload).metadata();
    expect(metadata.format).toBe('webp');
    expect([metadata.width, metadata.height]).toEqual([16, 12]);
  });

  it('defaults to WebP and supports JPEG output', async () => {
    const response = await convert({ format: 'jpeg', background: '#ffffff' }, await makePng());
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/jpeg');
    expect(response.headers['x-openpic-output-format']).toBe('jpeg');
  });

  it('rejects a missing file', async () => {
    const response = await convert({ format: 'webp' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('rejects unsupported input by content, not filename', async () => {
    const response = await convert(
      { format: 'webp' },
      Buffer.from('this is not an image'),
      'looks-like.png',
      'image/png',
    );
    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({ error: { code: 'UNSUPPORTED_FORMAT' } });
  });

  it('rejects invalid conversion options', async () => {
    const response = await convert({ format: 'webp', quality: '0' }, await makePng());
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('rejects conflicting resize modes', async () => {
    const response = await convert(
      { format: 'webp', percentage: '50', longestEdge: '16' },
      await makePng(),
    );
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('requires multipart/form-data', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/convert',
      headers: { 'content-type': 'application/json' },
      payload: { format: 'webp' },
    });
    expect(response.statusCode).toBe(415);
  });

  it('enforces the multipart file size limit', async () => {
    const oversized = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(1_200_000),
    ]);
    const response = await convert({ format: 'webp' }, oversized);
    expect(response.statusCode).toBe(413);
  });

  it('enforces the pixel limit', async () => {
    const response = await convert({ format: 'webp' }, await makePng(1200, 1200));
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ error: { code: 'IMAGE_TOO_LARGE' } });
  });
});

describe('OpenAPI', () => {
  it('documents the multipart conversion request and binary response', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/docs/json' });
    expect(response.statusCode).toBe(200);

    const document = response.json() as {
      paths: Record<
        string,
        {
          post?: {
            requestBody?: { content?: Record<string, unknown> };
            responses?: Record<string, { content?: Record<string, unknown> }>;
          };
        }
      >;
    };

    const convert = document.paths['/api/v1/convert']?.post;
    expect(convert?.requestBody?.content).toHaveProperty('multipart/form-data');
    expect(convert?.responses?.['200']?.content).toHaveProperty('application/octet-stream');
  });
});
