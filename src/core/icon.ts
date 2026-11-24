import { AppError } from './errors.js';

export interface IconImage {
  readonly size: number;
  readonly png: Buffer;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ICNS_TYPE_BY_SIZE: Readonly<Record<number, string>> = {
  16: 'icp4',
  32: 'icp5',
  64: 'icp6',
  128: 'ic07',
  256: 'ic08',
  512: 'ic09',
  1024: 'ic10',
};

function assertPng(image: IconImage): void {
  if (!image.png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new AppError('CONVERSION_FAILED', 'Icon source is not a PNG image', 500);
  }
}

function assertSizes(images: readonly IconImage[]): void {
  if (images.length === 0) {
    throw new AppError('INVALID_ICON_SIZES', 'At least one icon size is required', 400);
  }
}

/**
 * Builds a PNG-based ICO bundle. Modern Windows and every current browser
 * accept PNG payloads inside ICO containers. The largest image is written
 * first so naive decoders pick a useful frame.
 */
export function buildIco(images: readonly IconImage[]): Buffer {
  assertSizes(images);

  const sorted = [...images].sort((a, b) => b.size - a.size);
  for (const image of sorted) {
    if (!Number.isInteger(image.size) || image.size < 1 || image.size > 256) {
      throw new AppError('INVALID_ICON_SIZES', 'ICO sizes must be between 1 and 256', 400);
    }
    assertPng(image);
  }

  const headerSize = 6 + sorted.length * 16;
  const totalSize = sorted.reduce((sum, image) => sum + image.png.length, headerSize);
  const output = Buffer.alloc(totalSize);

  output.writeUInt16LE(0, 0); // reserved
  output.writeUInt16LE(1, 2); // icon
  output.writeUInt16LE(sorted.length, 4);

  let offset = headerSize;
  sorted.forEach((image, index) => {
    const entry = 6 + index * 16;
    output.writeUInt8(image.size >= 256 ? 0 : image.size, entry);
    output.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1);
    output.writeUInt8(0, entry + 2); // palette size
    output.writeUInt8(0, entry + 3); // reserved
    output.writeUInt16LE(1, entry + 4); // color planes
    output.writeUInt16LE(32, entry + 6); // bits per pixel
    output.writeUInt32LE(image.png.length, entry + 8);
    output.writeUInt32LE(offset, entry + 12);
    image.png.copy(output, offset);
    offset += image.png.length;
  });

  return output;
}

/**
 * Builds an ICNS bundle with PNG payloads. ICNS has no 48px type, so callers
 * must filter unsupported sizes before calling this function.
 */
export function buildIcns(images: readonly IconImage[]): Buffer {
  assertSizes(images);

  const sorted = [...images].sort((a, b) => a.size - b.size);
  for (const image of sorted) {
    if (ICNS_TYPE_BY_SIZE[image.size] === undefined) {
      throw new AppError(
        'INVALID_ICON_SIZES',
        'ICNS supports sizes 16, 32, 64, 128, 256, 512 and 1024',
        400,
      );
    }
    assertPng(image);
  }

  const totalSize = sorted.reduce((sum, image) => sum + 8 + image.png.length, 8);
  const output = Buffer.alloc(totalSize);
  output.write('icns', 0, 'latin1');
  output.writeUInt32BE(totalSize, 4);

  let offset = 8;
  for (const image of sorted) {
    const type = ICNS_TYPE_BY_SIZE[image.size];
    if (type === undefined) continue;
    output.write(type, offset, 'latin1');
    output.writeUInt32BE(8 + image.png.length, offset + 4);
    image.png.copy(output, offset + 8);
    offset += 8 + image.png.length;
  }

  return output;
}

export function icnsSupportsSize(size: number): boolean {
  return ICNS_TYPE_BY_SIZE[size] !== undefined;
}
