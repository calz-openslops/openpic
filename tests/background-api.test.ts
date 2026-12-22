import { createServer, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { createTestApp } from './helpers/app.js';
import { makeMultipart, makePng } from './helpers/images.js';

let sidecar: Server | undefined;

async function startSidecar(width: number, height: number): Promise<string> {
  const cutout = await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 87, b: 34, alpha: 0 },
    },
  })
    .png()
    .toBuffer();

  sidecar = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(cutout);
  });
  await new Promise<void>((resolve) => sidecar?.listen(0, '127.0.0.1', resolve));
  const address = sidecar.address();
  if (address === null || typeof address === 'string') throw new Error('no sidecar address');
  return `http://127.0.0.1:${address.port}`;
}

const sidecarUrl = await startSidecar(16, 12);
const { app, close } = await createTestApp({
  MAX_FILE_SIZE_MB: '10',
  MAX_PIXELS_MP: '10',
  CONVERSION_TIMEOUT_SECONDS: '5',
  BG_REMOVER_URL: sidecarUrl,
});

afterAll(async () => {
  await close();
  if (sidecar) {
    await new Promise<void>((resolve) => sidecar?.close(() => resolve()));
  }
});

async function convert(fields: Record<string, string>, file?: Buffer, filename = 'sample.png') {
  const multipart = makeMultipart({ fields, file: file ?? (await makePng(64, 64)), filename });
  return app.inject({
    method: 'POST',
    url: '/api/v1/convert',
    headers: { 'content-type': multipart.contentType },
    payload: multipart.body,
  });
}

describe('POST /api/v1/convert background removal', () => {
  it('returns a transparent PNG from the mocked sidecar', async () => {
    const response = await convert({ format: 'png', removeBackground: 'true' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-openpic-output-format']).toBe('png');
    const metadata = await sharp(response.rawPayload).metadata();
    expect(metadata.hasAlpha).toBe(true);
    expect([metadata.width, metadata.height]).toEqual([16, 12]);
  });

  it('renders a solid background', async () => {
    const response = await convert({
      format: 'png',
      removeBackground: 'true',
      backgroundMode: 'solid',
      background: '#102030',
    });
    expect(response.statusCode).toBe(200);
    const { data, info } = await sharp(response.rawPayload)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    expect([data[0], data[1], data[2]]).toEqual([0x10, 0x20, 0x30]);
  });

  it('expands the store-product preset', async () => {
    const response = await convert({ preset: 'store-product' }, await makePng(64, 64));
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-openpic-output-format']).toBe('webp');
    const metadata = await sharp(response.rawPayload).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.hasAlpha).toBe(false);
  });

  it('returns a clear error when the sidecar is down', async () => {
    const { app: offlineApp, close: closeOffline } = await createTestApp({
      MAX_FILE_SIZE_MB: '1',
      MAX_PIXELS_MP: '1',
      BG_REMOVER_URL: 'http://127.0.0.1:1',
    });
    try {
      const multipart = makeMultipart({
        fields: { format: 'png', removeBackground: 'true' },
        file: await makePng(16, 16),
      });
      const response = await offlineApp.inject({
        method: 'POST',
        url: '/api/v1/convert',
        headers: { 'content-type': multipart.contentType },
        payload: multipart.body,
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ error: { code: 'BACKGROUND_UNAVAILABLE' } });
    } finally {
      await closeOffline();
    }
  });
});

describe('GET /api/v1/presets', () => {
  it('lists the built-in presets', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/presets' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { presets: Array<{ id: string; fields: unknown }> };
    expect(body.presets.map((preset) => preset.id)).toEqual([
      'store-product',
      'web-optimize',
      'icon-pack',
      'thumbnail',
    ]);
    expect(body.presets[0]?.fields).toMatchObject({ removeBackground: true });
  });

  it('exposes background models and modes on the formats endpoint', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/formats' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      background: { defaultModel: string; modes: string[]; models: Array<{ id: string }> };
    };
    expect(body.background.defaultModel).toBe('birefnet-general-lite');
    expect(body.background.modes).toEqual(['transparent', 'solid', 'blur']);
    expect(body.background.models.map((model) => model.id)).toEqual([
      'u2netp',
      'isnet-general-use',
      'birefnet-general-lite',
      'birefnet-general',
    ]);
  });
});

describe('POST /api/v1/convert preset validation', () => {
  it('rejects an unknown preset', async () => {
    const response = await convert({ preset: 'not-a-preset' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'UNKNOWN_PRESET' } });
  });
});
