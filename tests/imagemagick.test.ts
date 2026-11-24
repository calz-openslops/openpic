import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { convertImage, type ConvertOptions } from '../src/core/convert.js';
import { magickBinary } from '../src/core/engines/magick.js';
import { detectFormat } from '../src/core/formats.js';
import { makePng } from './helpers/images.js';

const limits = { maxPixels: 10_000_000, timeoutSeconds: 30 };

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

function hasMagick(): boolean {
  try {
    execFileSync(magickBinary(), ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const available = hasMagick();

function fixture(name: string): Promise<Buffer> {
  return readFile(new URL(`../scripts/fixtures/${name}`, import.meta.url));
}

describe.skipIf(!available)('ImageMagick engine', () => {
  it('decodes the HEIC fixture', async () => {
    const input = await fixture('sample.heic');
    expect(detectFormat(input)?.id).toBe('heic');

    const result = await convertImage(input, { ...base, format: 'webp' }, limits);
    expect(result.inputFormat.id).toBe('heic');
    expect(result.outputFormat.id).toBe('webp');
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
    expect(result.data.subarray(0, 4).toString('latin1')).toBe('RIFF');
  });

  it('decodes the DNG fixture as camera RAW', async () => {
    const input = await fixture('sample.dng');
    expect(detectFormat(input)?.id).toBe('dng');

    const result = await convertImage(input, { ...base, format: 'jpeg' }, limits);
    expect(result.inputFormat.engine).toBe('raw');
    expect(result.data.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  });

  it('writes BMP, TGA, JXL and JP2 and reads BMP/TGA back', async () => {
    const png = await makePng(32, 24);

    const bmp = await convertImage(png, { ...base, format: 'bmp' }, limits);
    expect(bmp.data.subarray(0, 2).toString('latin1')).toBe('BM');
    const fromBmp = await convertImage(bmp.data, { ...base, format: 'png' }, limits);
    expect(fromBmp.inputFormat.id).toBe('bmp');
    expect(fromBmp.width).toBe(32);
    expect(fromBmp.height).toBe(24);

    const tga = await convertImage(png, { ...base, format: 'tga' }, limits);
    expect([2, 3, 10, 11]).toContain(tga.data.readUInt8(2));
    const fromTga = await convertImage(tga.data, { ...base, format: 'png' }, limits);
    expect(fromTga.inputFormat.id).toBe('tga');

    const jxl = await convertImage(png, { ...base, format: 'jxl' }, limits);
    expect(jxl.data.length).toBeGreaterThan(0);

    const jp2 = await convertImage(png, { ...base, format: 'jp2' }, limits);
    expect(jp2.data.subarray(0, 12)).toEqual(
      Buffer.from([0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
    );
  });

  it('keeps every frame when an animated GIF is written back to GIF or WebP', async () => {
    const input = await fixture('animated.gif');
    const source = await sharp(input).metadata();
    expect(source.pages).toBeGreaterThan(1);

    const webp = await convertImage(input, { ...base, format: 'webp' }, limits);
    expect(webp.warnings).toEqual([]);
    expect(webp.width).toBe(source.width);
    expect(webp.height).toBe(source.height);
    const webpMeta = await sharp(webp.data).metadata();
    expect(webpMeta.pages).toBe(source.pages);

    const gif = await convertImage(input, { ...base, format: 'gif' }, limits);
    expect(gif.warnings).toEqual([]);
    expect((await sharp(gif.data).metadata()).pages).toBe(source.pages);

    const still = await convertImage(input, { ...base, format: 'png' }, limits);
    expect(still.warnings).toContain('only-first-frame');
    expect(still.height).toBe(source.height);
  });
});
