import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { convertImage, type ConvertOptions } from '../src/core/convert.js';
import { AppError } from '../src/core/errors.js';
import { makeAvif, makeGif, makeJpeg, makePng, makeTiff, makeWebp } from './helpers/images.js';

const limits = { maxPixels: 10_000_000 };

const base: ConvertOptions = {
  format: 'webp',
  quality: 82,
  lossless: false,
  fit: 'inside',
  withoutEnlargement: true,
  background: '#ffffff',
  autoOrient: true,
  keepMetadata: false,
};

async function expectAppError(
  promise: Promise<unknown>,
  code: string,
  statusCode: number,
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(AppError);
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    expect((error as AppError).statusCode).toBe(statusCode);
  }
}

describe('convertImage', () => {
  it('converts PNG to each supported output', async () => {
    const input = await makePng(32, 24);

    for (const format of ['webp', 'avif', 'jpeg', 'png', 'gif', 'tiff']) {
      const result = await convertImage(input, { ...base, format }, limits);
      expect(result.outputFormat.id).toBe(format);
      expect(result.width).toBe(32);
      expect(result.height).toBe(24);
      expect(result.outputBytes).toBeGreaterThan(0);
    }
  });

  it('accepts every sharp input format', async () => {
    const inputs = [
      await makeJpeg(),
      await makePng(),
      await makeWebp(),
      await makeAvif(),
      await makeGif(),
      await makeTiff(),
    ];

    for (const input of inputs) {
      const result = await convertImage(input, base, limits);
      expect(result.outputFormat.id).toBe('webp');
    }
  });

  it('flattens transparency for JPEG and preserves it for PNG', async () => {
    const input = await makePng(20, 20, 0.25);

    const jpeg = await convertImage(input, { ...base, format: 'jpeg' }, limits);
    expect((await sharp(jpeg.data).metadata()).hasAlpha).toBe(false);

    const png = await convertImage(input, { ...base, format: 'png' }, limits);
    expect((await sharp(png.data).metadata()).hasAlpha).toBe(true);
  });

  it('supports lossless WebP and rejects lossless JPEG', async () => {
    const input = await makePng();
    const webp = await convertImage(input, { ...base, lossless: true }, limits);
    expect(webp.outputFormat.id).toBe('webp');

    await expectAppError(
      convertImage(input, { ...base, format: 'jpeg', lossless: true }, limits),
      'LOSSLESS_NOT_SUPPORTED',
      400,
    );
  });

  it('rejects unknown output formats', async () => {
    await expectAppError(
      convertImage(await makePng(), { ...base, format: 'bmp' }, limits),
      'UNSUPPORTED_OUTPUT_FORMAT',
      400,
    );
  });

  it('rejects unrecognized input and corrupt images', async () => {
    await expectAppError(
      convertImage(Buffer.from('not an image'), base, limits),
      'UNSUPPORTED_FORMAT',
      415,
    );

    const corruptPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(100),
    ]);
    await expectAppError(convertImage(corruptPng, base, limits), 'INVALID_IMAGE', 422);
  });

  it('applies resize modes', async () => {
    const input = await makePng(32, 24);

    const longest = await convertImage(input, { ...base, longestEdge: 16 }, limits);
    expect([longest.width, longest.height]).toEqual([16, 12]);

    const percentage = await convertImage(input, { ...base, percentage: 50 }, limits);
    expect([percentage.width, percentage.height]).toEqual([16, 12]);

    const cover = await convertImage(
      input,
      { ...base, width: 10, height: 10, fit: 'cover' },
      limits,
    );
    expect([cover.width, cover.height]).toEqual([10, 10]);
  });

  it('does not enlarge by default and can preserve metadata', async () => {
    const input = await makePng(32, 24);

    const notEnlarged = await convertImage(input, { ...base, longestEdge: 100 }, limits);
    expect([notEnlarged.width, notEnlarged.height]).toEqual([32, 24]);

    const orientedInput = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 3,
        background: { r: 19, g: 27, b: 43 },
      },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const withoutMetadata = await convertImage(
      orientedInput,
      { ...base, autoOrient: false, keepMetadata: false },
      limits,
    );
    expect((await sharp(withoutMetadata.data).metadata()).orientation).toBeUndefined();

    const withMetadata = await convertImage(
      orientedInput,
      { ...base, autoOrient: false, keepMetadata: true },
      limits,
    );
    expect((await sharp(withMetadata.data).metadata()).orientation).toBe(6);
  });

  it('auto-orients EXIF-rotated input', async () => {
    const input = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 3,
        background: { r: 19, g: 27, b: 43 },
      },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const oriented = await convertImage(input, { ...base, longestEdge: 20 }, limits);
    expect([oriented.width, oriented.height]).toEqual([10, 20]);

    const raw = await convertImage(input, { ...base, longestEdge: 20, autoOrient: false }, limits);
    expect([raw.width, raw.height]).toEqual([20, 10]);
  });

  it('enforces the input pixel limit', async () => {
    const input = await makePng(1200, 1200);
    await expectAppError(
      convertImage(input, base, { maxPixels: 1_000_000 }),
      'IMAGE_TOO_LARGE',
      413,
    );
  });
});
