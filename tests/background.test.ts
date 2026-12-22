import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { BackgroundRemovalRequest, BackgroundRemovalService } from '../src/core/background.js';
import { convertImage, type ConvertOptions } from '../src/core/convert.js';
import { AppError } from '../src/core/errors.js';
import { makePng } from './helpers/images.js';

const base: ConvertOptions = {
  format: 'png',
  quality: 82,
  lossless: false,
  fit: 'inside',
  withoutEnlargement: true,
  background: '#ffffff',
  autoOrient: true,
  keepMetadata: false,
};

async function transparentCutout(width = 16, height = 12): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 87, b: 34, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
}

function fakeRemover(cutout: Buffer): {
  remover: BackgroundRemovalService;
  calls: BackgroundRemovalRequest[];
} {
  const calls: BackgroundRemovalRequest[] = [];
  return {
    calls,
    remover: {
      remove: vi.fn(async (_input: Buffer, request: BackgroundRemovalRequest) => {
        calls.push(request);
        return cutout;
      }),
    },
  };
}

describe('background removal pipeline', () => {
  it('runs before resize and keeps transparency in the output', async () => {
    const cutout = await transparentCutout(16, 12);
    const { remover, calls } = fakeRemover(cutout);

    const result = await convertImage(
      await makePng(32, 24),
      { ...base, removeBackground: true },
      { maxPixels: 10_000_000, backgroundRemover: remover, defaultBackgroundModel: 'u2netp' },
    );

    expect(calls).toEqual([{ model: 'u2netp', timeoutMs: 180_000 }]);
    expect(result.outputFormat.id).toBe('png');
    expect([result.width, result.height]).toEqual([16, 12]);
    const metadata = await sharp(result.data).metadata();
    expect(metadata.hasAlpha).toBe(true);
  });

  it('uses the explicitly selected model and solid background mode', async () => {
    const cutout = await transparentCutout(8, 8);
    const { remover, calls } = fakeRemover(cutout);

    const result = await convertImage(
      await makePng(8, 8),
      {
        ...base,
        removeBackground: true,
        backgroundMode: 'solid',
        background: '#102030',
        backgroundModel: 'birefnet-general',
      },
      { maxPixels: 10_000_000, backgroundRemover: remover },
    );

    expect(calls[0]?.model).toBe('birefnet-general');
    const metadata = await sharp(result.data).metadata();
    expect(metadata.hasAlpha).toBe(false);
    const { data, info } = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    expect([data[0], data[1], data[2]]).toEqual([0x10, 0x20, 0x30]);
  });

  it('forwards alphaMatting when enabled', async () => {
    const cutout = await transparentCutout(8, 8);
    const { remover, calls } = fakeRemover(cutout);

    await convertImage(
      await makePng(8, 8),
      { ...base, removeBackground: true, alphaMatting: true },
      { maxPixels: 10_000_000, backgroundRemover: remover },
    );

    expect(calls).toEqual([
      { model: 'birefnet-general-lite', timeoutMs: 180_000, alphaMatting: true },
    ]);
  });

  it('renders a blurred background without subject color halo', async () => {
    // 32x32 image: pure blue background with an 8x8 pure red subject in the center.
    const width = 32;
    const height = 32;
    const origRaw = Buffer.alloc(width * height * 3);
    const cutoutRaw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const isSubject = x >= 12 && x < 20 && y >= 12 && y < 20;
        const idx3 = (y * width + x) * 3;
        const idx4 = (y * width + x) * 4;
        origRaw[idx3] = isSubject ? 255 : 0;
        origRaw[idx3 + 1] = 0;
        origRaw[idx3 + 2] = isSubject ? 0 : 255;
        cutoutRaw[idx4] = isSubject ? 255 : 0;
        cutoutRaw[idx4 + 1] = 0;
        cutoutRaw[idx4 + 2] = 0;
        cutoutRaw[idx4 + 3] = isSubject ? 255 : 0;
      }
    }
    const original = await sharp(origRaw, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();
    const cutout = await sharp(cutoutRaw, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();
    const { remover } = fakeRemover(cutout);

    const result = await convertImage(
      original,
      { ...base, removeBackground: true, backgroundMode: 'blur' },
      { maxPixels: 10_000_000, backgroundRemover: remover },
    );

    const { data, info } = await sharp(result.data)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let opaque = true;
    for (let index = 3; index < data.length; index += info.channels) {
      if (data[index] !== 255) opaque = false;
    }
    expect(opaque).toBe(true);
    // Background pixel directly adjacent to the red subject must stay blue, not red-tinted.
    const adjacent = (16 * width + 11) * info.channels;
    expect(data[adjacent]).toBeLessThan(15);
    expect(data[adjacent + 2]).toBeGreaterThan(240);
  });

  it('keeps only the first frame of an animation when removing the background', async () => {
    const animated = await readFile(new URL('../scripts/fixtures/animated.gif', import.meta.url));
    const cutout = await transparentCutout(32, 32);
    const { remover } = fakeRemover(cutout);

    const result = await convertImage(
      animated,
      { ...base, removeBackground: true },
      { maxPixels: 10_000_000, backgroundRemover: remover },
    );

    expect(result.warnings).toContain('only-first-frame');
    expect([result.width, result.height]).toEqual([32, 32]);
  });

  it('fails cleanly when no background remover is configured', async () => {
    await expect(
      convertImage(await makePng(), { ...base, removeBackground: true }, { maxPixels: 10_000_000 }),
    ).rejects.toMatchObject({ code: 'BACKGROUND_UNAVAILABLE', statusCode: 503 });
  });

  it('propagates sidecar failures as AppError', async () => {
    const remover: BackgroundRemovalService = {
      remove: async () => {
        throw new AppError(
          'BACKGROUND_UNAVAILABLE',
          'Background removal service is unavailable',
          503,
        );
      },
    };

    await expect(
      convertImage(
        await makePng(),
        { ...base, removeBackground: true },
        { maxPixels: 10_000_000, backgroundRemover: remover },
      ),
    ).rejects.toMatchObject({ code: 'BACKGROUND_UNAVAILABLE', statusCode: 503 });
  });
});
