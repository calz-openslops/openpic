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

  it('renders a blurred background with an opaque result', async () => {
    const cutout = await transparentCutout(8, 8);
    const { remover } = fakeRemover(cutout);

    const result = await convertImage(
      await makePng(8, 8),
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
