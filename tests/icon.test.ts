import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { convertImage, type ConvertOptions } from '../src/core/convert.js';
import { AppError } from '../src/core/errors.js';
import { buildIcns, buildIco, type IconImage } from '../src/core/icon.js';
import { makePng } from './helpers/images.js';

const limits = { maxPixels: 10_000_000 };

const base: ConvertOptions = {
  format: 'ico',
  quality: 82,
  lossless: false,
  fit: 'inside',
  withoutEnlargement: true,
  background: '#ffffff',
  autoOrient: true,
  keepMetadata: false,
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fakePng(tag: string): Buffer {
  return Buffer.concat([PNG_SIGNATURE, Buffer.from(tag, 'utf8')]);
}

function iconImages(sizes: readonly number[]): IconImage[] {
  return sizes.map((size) => ({ size, png: fakePng(`size-${size}`) }));
}

interface IcoEntry {
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly offset: number;
}

function parseIco(buffer: Buffer): IcoEntry[] {
  const count = buffer.readUInt16LE(4);
  const entries: IcoEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    const offset = 6 + index * 16;
    entries.push({
      width: buffer.readUInt8(offset) || 256,
      height: buffer.readUInt8(offset + 1) || 256,
      length: buffer.readUInt32LE(offset + 8),
      offset: buffer.readUInt32LE(offset + 12),
    });
  }

  return entries;
}

interface IcnsEntry {
  readonly type: string;
  readonly length: number;
}

function parseIcns(buffer: Buffer): IcnsEntry[] {
  expect(buffer.toString('latin1', 0, 4)).toBe('icns');
  expect(buffer.readUInt32BE(4)).toBe(buffer.length);

  const entries: IcnsEntry[] = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('latin1', offset, offset + 4);
    const length = buffer.readUInt32BE(offset + 4);
    entries.push({ type, length });
    offset += length;
  }

  return entries;
}

async function expectAppError(
  promise: Promise<unknown>,
  code: string,
  statusCode: number,
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(AppError);
  try {
    await promise;
  } catch (error) {
    expect((error as AppError).code).toBe(code);
    expect((error as AppError).statusCode).toBe(statusCode);
  }
}

describe('icon bundle writers', () => {
  it('writes a PNG-based ICO with largest image first', () => {
    const data = buildIco(iconImages([16, 32, 256, 64]));
    const entries = parseIco(data);

    expect(data.readUInt16LE(0)).toBe(0);
    expect(data.readUInt16LE(2)).toBe(1);
    expect(entries.map((entry) => entry.width)).toEqual([256, 64, 32, 16]);
    for (const entry of entries) {
      expect(data.subarray(entry.offset, entry.offset + 8)).toEqual(PNG_SIGNATURE);
      expect(entry.length).toBeGreaterThan(8);
    }
  });

  it('writes an ICNS with the matching type codes', () => {
    const data = buildIcns(iconImages([16, 32, 64, 128, 256, 512, 1024]));
    expect(parseIcns(data).map((entry) => entry.type)).toEqual([
      'icp4',
      'icp5',
      'icp6',
      'ic07',
      'ic08',
      'ic09',
      'ic10',
    ]);
  });

  it('rejects empty, non-PNG and unsupported bundles', () => {
    expect(() => buildIco([])).toThrow(AppError);
    expect(() => buildIco([{ size: 16, png: Buffer.from('not png') }])).toThrow(AppError);
    expect(() => buildIco([{ size: 512, png: fakePng('large') }])).toThrow(AppError);
    expect(() => buildIcns([{ size: 48, png: fakePng('48') }])).toThrow(AppError);
  });
});

describe('icon conversion', () => {
  it('converts a PNG into every default ICO size', async () => {
    const result = await convertImage(await makePng(512, 512), base, limits);
    const entries = parseIco(result.data);

    expect(result.outputFormat.id).toBe('ico');
    expect(result.width).toBe(256);
    expect(result.height).toBe(256);
    expect(entries.map((entry) => entry.width)).toEqual([256, 128, 64, 48, 32, 16]);
    expect(result.warnings).toEqual([]);
  });

  it('uses requested sizes and warns about unsupported and upscaled ones', async () => {
    const result = await convertImage(
      await makePng(16, 16),
      { ...base, sizes: [16, 32, 48] },
      limits,
    );

    expect(parseIco(result.data).map((entry) => entry.width)).toEqual([48, 32, 16]);
    expect(result.warnings).toContain('icon-upscaled:48,32');
  });

  it('drops the unsupported 48px ICNS size with a warning', async () => {
    const result = await convertImage(
      await makePng(64, 64),
      { ...base, format: 'icns', sizes: [16, 48, 64] },
      limits,
    );

    expect(parseIcns(result.data).map((entry) => entry.type)).toEqual(['icp4', 'icp6']);
    expect(result.warnings).toContain('icon-size-unsupported:48');
  });

  it('rejects an ICNS request with only unsupported sizes', async () => {
    await expectAppError(
      convertImage(await makePng(), { ...base, format: 'icns', sizes: [48] }, limits),
      'INVALID_ICON_SIZES',
      400,
    );
  });

  it('ignores resize controls for icon output and keeps the first frame', async () => {
    const animated = await readFile(new URL('../scripts/fixtures/animated.gif', import.meta.url));
    const result = await convertImage(animated, { ...base, width: 64, sizes: [16, 32] }, limits);

    expect(parseIco(result.data).map((entry) => entry.width)).toEqual([32, 16]);
    expect(result.warnings).toContain('icon-resize-ignored');
    expect(result.warnings).toContain('only-first-frame');
  });
});
