import { createServer, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { AppError } from '../src/core/errors.js';
import { HttpBackgroundRemover } from '../src/jobs/background-remover.js';
import { ConversionQueue } from '../src/jobs/conversion-queue.js';

let server: Server | undefined;

function png(): Promise<Buffer> {
  return sharp({
    create: {
      width: 4,
      height: 4,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
}

async function startServer(handler: (response: ServerResponse) => void): Promise<string> {
  server = createServer((_request, response) => handler(response));
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no server address');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  if (!server) return;
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  server = undefined;
});

function remover(url: string): HttpBackgroundRemover {
  return new HttpBackgroundRemover(url, new ConversionQueue(1));
}

describe('HttpBackgroundRemover', () => {
  it('posts the image to the sidecar and returns its PNG', async () => {
    const cutout = await png();
    const url = await startServer((response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(cutout);
    });

    const result = await remover(url).remove(Buffer.from('input'), {
      model: 'u2netp',
      timeoutMs: 1_000,
    });
    expect(result.equals(cutout)).toBe(true);
  });

  it('sends alpha_matting form field when alphaMatting is enabled', async () => {
    const cutout = await png();
    let bodyText = '';
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        bodyText = Buffer.concat(chunks).toString('utf8');
        response.writeHead(200, { 'content-type': 'image/png' });
        response.end(cutout);
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no server address');
    const url = `http://127.0.0.1:${address.port}`;

    await remover(url).remove(Buffer.from('input'), {
      model: 'birefnet-general-lite',
      timeoutMs: 1_000,
      alphaMatting: true,
    });
    expect(bodyText).toContain('name="alpha_matting"');
    expect(bodyText).toContain('true');
  });

  it('maps sidecar 5xx responses to BACKGROUND_UNAVAILABLE', async () => {
    const url = await startServer((response) => {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'model failed' } }));
    });

    await expect(
      remover(url).remove(Buffer.from('input'), { model: 'isnet-general-use', timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ code: 'BACKGROUND_UNAVAILABLE', statusCode: 503 });
  });

  it('maps a 413 response to IMAGE_TOO_LARGE', async () => {
    const url = await startServer((response) => {
      response.writeHead(413, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'too large' } }));
    });

    await expect(
      remover(url).remove(Buffer.from('input'), { model: 'u2netp', timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ code: 'IMAGE_TOO_LARGE', statusCode: 413 });
  });

  it('rejects non-PNG sidecar payloads', async () => {
    const url = await startServer((response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end('not a png');
    });

    await expect(
      remover(url).remove(Buffer.from('input'), { model: 'u2netp', timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ code: 'BACKGROUND_INVALID_RESPONSE', statusCode: 502 });
  });

  it('times out a stalled sidecar', async () => {
    const url = await startServer(() => {
      // Deliberately never respond.
    });

    await expect(
      remover(url).remove(Buffer.from('input'), { model: 'u2netp', timeoutMs: 50 }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
