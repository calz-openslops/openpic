import { afterAll, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { createTestApp } from './helpers/app.js';
import {
  makeBatchMultipart,
  makeJpeg,
  makePng,
  makeWebp,
  type BatchFileInput,
} from './helpers/images.js';

const { app, close } = await createTestApp({
  MAX_FILE_SIZE_MB: '1',
  MAX_FILES_PER_BATCH: '3',
  MAX_PIXELS_MP: '1',
  CONVERSION_TIMEOUT_SECONDS: '5',
  RETENTION_HOURS: '1',
});

afterAll(close);

interface BatchFileView {
  id: string;
  name: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'expired';
  inputFormat: string | null;
  outputFormat: string | null;
  outputBytes: number | null;
  width: number | null;
  height: number | null;
  error: { code: string; message: string } | null;
  downloadUrl: string | null;
}

interface BatchView {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'partial' | 'failed' | 'expired';
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  pendingFiles: number;
  expiresInSeconds: number | null;
  zipUrl: string | null;
  files: BatchFileView[];
}

async function createBatch(
  files: readonly BatchFileInput[],
  fields: Record<string, string | number | boolean> = { format: 'webp' },
  fileOptions?: unknown,
) {
  const multipart = makeBatchMultipart(files, fields, fileOptions);
  return app.inject({
    method: 'POST',
    url: '/api/v1/batches',
    headers: { 'content-type': multipart.contentType },
    payload: multipart.body,
  });
}

async function waitForBatch(id: string): Promise<BatchView> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const response = await app.inject({ method: 'GET', url: `/api/v1/batches/${id}` });
    expect(response.statusCode).toBe(200);
    const batch = response.json() as BatchView;
    if (['completed', 'partial', 'failed', 'expired'].includes(batch.status)) return batch;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Batch ${id} did not complete in time`);
}

function imageFile(buffer: Buffer, filename: string, mime: string): BatchFileInput {
  return { buffer, filename, mime };
}

describe('batch API', () => {
  it('converts multiple files, exposes per-file downloads and a ZIP', async () => {
    const response = await createBatch(
      [
        imageFile(await makePng(32, 24), 'a.png', 'image/png'),
        imageFile(await makeJpeg(24, 32), 'b.jpg', 'image/jpeg'),
        imageFile(await makeWebp(20, 20), 'c.webp', 'image/webp'),
      ],
      { format: 'webp', quality: '80', longestEdge: '16' },
    );

    expect(response.statusCode).toBe(202);
    expect(response.headers.location).toMatch(/^\/api\/v1\/batches\/[a-f0-9]{32}$/);
    const created = response.json() as BatchView;
    expect(created.totalFiles).toBe(3);
    expect(created.files).toHaveLength(3);

    const batch = await waitForBatch(created.id);
    expect(batch.status).toBe('completed');
    expect(batch.completedFiles).toBe(3);
    expect(batch.failedFiles).toBe(0);
    expect(batch.pendingFiles).toBe(0);
    expect(batch.expiresInSeconds).toBeGreaterThan(3_000);
    expect(batch.zipUrl).toBe(`/api/v1/batches/${batch.id}/download`);

    for (const file of batch.files) {
      expect(file.status).toBe('completed');
      expect(file.outputFormat).toBe('webp');
      expect(file.downloadUrl).toBe(`/api/v1/files/${file.id}`);

      const download = await app.inject({ method: 'GET', url: file.downloadUrl ?? '' });
      expect(download.statusCode).toBe(200);
      expect(download.headers['content-type']).toBe('image/webp');
      expect(download.headers['content-disposition']).toContain('inline');
      expect(download.rawPayload.length).toBe(file.outputBytes);

      const attachment = await app.inject({
        method: 'GET',
        url: `${file.downloadUrl}?download=1`,
      });
      expect(attachment.headers['content-disposition']).toContain('attachment');
    }

    const zipResponse = await app.inject({ method: 'GET', url: batch.zipUrl ?? '' });
    expect(zipResponse.statusCode).toBe(200);
    expect(zipResponse.headers['content-type']).toContain('application/zip');
    const entries = unzipSync(new Uint8Array(zipResponse.rawPayload));
    expect(Object.keys(entries).sort()).toEqual(['a.webp', 'b.webp', 'c.webp']);
    for (const content of Object.values(entries)) {
      expect(content.length).toBeGreaterThan(0);
    }
  });

  it('supports per-file output overrides', async () => {
    const response = await createBatch(
      [
        imageFile(await makePng(20, 20), 'one.png', 'image/png'),
        imageFile(await makePng(20, 20), 'two.png', 'image/png'),
      ],
      { format: 'webp' },
      [{ format: 'png' }, { format: 'jpeg', quality: '90' }],
    );
    expect(response.statusCode).toBe(202);

    const batch = await waitForBatch((response.json() as BatchView).id);
    expect(batch.status).toBe('completed');
    expect(batch.files.map((file) => file.outputFormat)).toEqual(['png', 'jpeg']);

    const png = await app.inject({ method: 'GET', url: batch.files[0]?.downloadUrl ?? '' });
    const jpeg = await app.inject({ method: 'GET', url: batch.files[1]?.downloadUrl ?? '' });
    expect(png.headers['content-type']).toBe('image/png');
    expect(jpeg.headers['content-type']).toBe('image/jpeg');
  });

  it('reports unsupported files per file and omits them from the ZIP', async () => {
    const response = await createBatch([
      imageFile(Buffer.from('not an image'), 'bad.png', 'image/png'),
      imageFile(await makePng(12, 12), 'good.png', 'image/png'),
    ]);
    expect(response.statusCode).toBe(202);

    const batch = await waitForBatch((response.json() as BatchView).id);
    expect(batch.status).toBe('partial');
    expect(batch.completedFiles).toBe(1);
    expect(batch.failedFiles).toBe(1);

    const failed = batch.files.find((file) => file.name === 'bad.png');
    expect(failed?.status).toBe('failed');
    expect(failed?.error?.code).toBe('UNSUPPORTED_FORMAT');
    expect(failed?.downloadUrl).toBeNull();

    const zipResponse = await app.inject({ method: 'GET', url: batch.zipUrl ?? '' });
    const entries = unzipSync(new Uint8Array(zipResponse.rawPayload));
    expect(Object.keys(entries)).toEqual(['good.webp']);
  });

  it('creates a terminal failed batch when every upload is unsupported', async () => {
    const response = await createBatch([
      imageFile(Buffer.from('bad one'), 'bad-one.png', 'image/png'),
      imageFile(Buffer.from('bad two'), 'bad-two.png', 'image/png'),
    ]);
    expect(response.statusCode).toBe(202);

    const batch = response.json() as BatchView;
    expect(batch.status).toBe('failed');
    expect(batch.failedFiles).toBe(2);
    expect(batch.completedFiles).toBe(0);
    expect(batch.zipUrl).toBeNull();
    expect(batch.expiresInSeconds).toBeGreaterThan(3_000);
    expect(batch.files.every((file) => file.error?.code === 'UNSUPPORTED_FORMAT')).toBe(true);
  });

  it('rejects an empty batch and a mismatched fileOptions array', async () => {
    const empty = await createBatch([], { format: 'webp' });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });

    const mismatched = await createBatch(
      [
        imageFile(await makePng(), 'one.png', 'image/png'),
        imageFile(await makePng(), 'two.png', 'image/png'),
      ],
      { format: 'webp' },
      [{ format: 'png' }],
    );
    expect(mismatched.statusCode).toBe(400);
    expect(mismatched.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('enforces the per-file size limit and the max file count', async () => {
    const oversized = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(1_200_000),
    ]);
    const tooLarge = await createBatch([imageFile(oversized, 'big.png', 'image/png')]);
    expect(tooLarge.statusCode).toBe(413);

    const fourFiles = await Promise.all(
      ['a', 'b', 'c', 'd'].map(async (name) =>
        imageFile(await makePng(8, 8), `${name}.png`, 'image/png'),
      ),
    );
    const tooMany = await createBatch(fourFiles);
    expect(tooMany.statusCode).toBe(400);
  });

  it('rejects unsupported output formats before creating a batch', async () => {
    const response = await createBatch([imageFile(await makePng(), 'a.png', 'image/png')], {
      format: 'psd',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'UNSUPPORTED_OUTPUT_FORMAT' } });
  });

  it('documents the batch multipart request, ZIP and file responses', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/docs/json' });
    expect(response.statusCode).toBe(200);
    const document = response.json() as {
      paths: Record<
        string,
        {
          post?: {
            requestBody?: { content?: Record<string, unknown> };
          };
          get?: {
            responses?: Record<string, { content?: Record<string, unknown> }>;
          };
        }
      >;
    };

    expect(document.paths['/api/v1/batches']?.post?.requestBody?.content).toHaveProperty(
      'multipart/form-data',
    );
    expect(
      document.paths['/api/v1/batches/{id}/download']?.get?.responses?.['200']?.content,
    ).toHaveProperty('application/zip');
    expect(document.paths['/api/v1/files/{id}']?.get?.responses?.['200']?.content).toHaveProperty(
      'application/octet-stream',
    );
  });

  it('returns standard errors for unknown batches and files', async () => {
    const batch = await app.inject({
      method: 'GET',
      url: '/api/v1/batches/00000000000000000000000000000000',
    });
    expect(batch.statusCode).toBe(404);

    const file = await app.inject({
      method: 'GET',
      url: '/api/v1/files/00000000000000000000000000000000',
    });
    expect(file.statusCode).toBe(404);
  });
});
