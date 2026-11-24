/**
 * Magic-byte detection helpers.
 *
 * Every check is defensive: buffers can be tiny, truncated or hostile. The
 * registry only trusts these signatures, never the filename or client MIME.
 */

export function ascii(buffer: Buffer, offset: number, length: number): string {
  return buffer.toString('latin1', offset, offset + length);
}

export function startsWith(buffer: Buffer, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

export function ftypBrands(buffer: Buffer): readonly string[] {
  if (buffer.length < 16 || ascii(buffer, 4, 4) !== 'ftyp') return [];

  const declaredSize = buffer.readUInt32BE(0);
  const boxEnd = Math.min(declaredSize >= 16 ? declaredSize : buffer.length, buffer.length, 4096);
  const brands: string[] = [];

  // The major brand is at offset 8. The 4-byte minor version follows, then the
  // compatible brands start at offset 16.
  if (8 + 4 <= boxEnd) brands.push(ascii(buffer, 8, 4));
  for (let offset = 16; offset + 4 <= boxEnd; offset += 4) {
    brands.push(ascii(buffer, offset, 4));
  }

  return brands;
}

export function isWebp(buffer: Buffer): boolean {
  return buffer.length >= 12 && ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 4) === 'WEBP';
}

export function isGif(buffer: Buffer): boolean {
  const signature = ascii(buffer, 0, 6);
  return signature === 'GIF87a' || signature === 'GIF89a';
}

export function isTiff(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  if (buffer[0] === 0x49 && buffer[1] === 0x49) {
    return (buffer[2] === 0x2a && buffer[3] === 0x00) || (buffer[2] === 0x2b && buffer[3] === 0x00);
  }
  if (buffer[0] === 0x4d && buffer[1] === 0x4d) {
    return (buffer[2] === 0x00 && buffer[3] === 0x2a) || (buffer[2] === 0x00 && buffer[3] === 0x2b);
  }
  return false;
}

export function isAvif(buffer: Buffer): boolean {
  return ftypBrands(buffer).some((brand) => brand === 'avif' || brand === 'avis');
}

const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

export function isHeic(buffer: Buffer): boolean {
  return ftypBrands(buffer).some((brand) => HEIC_BRANDS.has(brand));
}

export function isJp2(buffer: Buffer): boolean {
  const signature = [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a];
  if (startsWith(buffer, signature)) return true;
  return ftypBrands(buffer).some(
    (brand) => brand === 'jp2 ' || brand === 'jpx ' || brand === 'jpm ',
  );
}

export function isJxl(buffer: Buffer): boolean {
  if (startsWith(buffer, [0xff, 0x0a])) return true;
  const signature = [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a];
  if (startsWith(buffer, signature)) return true;
  return ftypBrands(buffer).some((brand) => brand === 'jxl ');
}

export function isSvg(buffer: Buffer): boolean {
  let text = buffer
    .subarray(0, 8192)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();

  text = text.replace(/^<\?xml[\s\S]*?\?>\s*/i, '');
  while (/^<!--[\s\S]*?-->\s*/i.test(text)) {
    text = text.replace(/^<!--[\s\S]*?-->\s*/i, '');
  }

  const doctype = /^<!DOCTYPE\s+([^\s>]+)[^>]*>\s*/i.exec(text);
  if (doctype) {
    if (!/^svg$/i.test(doctype[1] ?? '')) return false;
    text = text.slice(doctype[0].length);
  }

  return /^<(?:[A-Za-z_][\w.-]*:)?svg[\s>]/i.test(text);
}

export function isBmp(buffer: Buffer): boolean {
  return buffer.length >= 26 && ascii(buffer, 0, 2) === 'BM';
}

export function isIco(buffer: Buffer): boolean {
  if (buffer.length < 6) return false;
  return buffer.readUInt16LE(0) === 0 && buffer.readUInt16LE(2) === 1 && buffer.readUInt16LE(4) > 0;
}

export function isIcns(buffer: Buffer): boolean {
  return buffer.length >= 8 && ascii(buffer, 0, 4) === 'icns' && buffer.readUInt32BE(4) >= 8;
}

export function isPsd(buffer: Buffer): boolean {
  if (buffer.length < 6 || ascii(buffer, 0, 4) !== '8BPS') return false;
  const version = buffer.readUInt16BE(4);
  return version === 1 || version === 2;
}

export function isDds(buffer: Buffer): boolean {
  return buffer.length >= 4 && ascii(buffer, 0, 4) === 'DDS ';
}

export function isPcx(buffer: Buffer): boolean {
  if (buffer.length < 128 || buffer[0] !== 0x0a) return false;
  if (![0, 2, 3, 4, 5].includes(buffer[1] ?? -1)) return false;
  if (buffer[2] !== 0 && buffer[2] !== 1) return false;
  return [1, 2, 4, 8, 24, 32].includes(buffer[3] ?? -1);
}

export function isPnm(buffer: Buffer): boolean {
  if (buffer.length < 3 || buffer[0] !== 0x50) return false;
  const kind = buffer[1];
  if (kind === undefined || kind < 0x31 || kind > 0x36) return false;
  const separator = buffer[2];
  return separator === 0x20 || separator === 0x09 || separator === 0x0a || separator === 0x0d;
}

export function isXpm(buffer: Buffer): boolean {
  const text = buffer.subarray(0, 64).toString('latin1').trimStart();
  return text.startsWith('/* XPM */');
}

export function isTga(buffer: Buffer): boolean {
  if (buffer.length < 18) return false;

  const footer = buffer.subarray(buffer.length - 18, buffer.length - 1).toString('latin1');
  if (footer === 'TRUEVISION-XFILE.') return true;

  const idLength = buffer[0] ?? 0;
  const colorMapType = buffer[1] ?? 0;
  const imageType = buffer[2] ?? 0;
  if (colorMapType > 1) return false;
  if (![1, 2, 3, 9, 10, 11].includes(imageType)) return false;
  if (colorMapType === 0 && (imageType === 1 || imageType === 9)) return false;

  const width = buffer.readUInt16LE(12);
  const height = buffer.readUInt16LE(14);
  const bitsPerPixel = buffer[16] ?? 0;
  if (width === 0 || height === 0) return false;
  if (![8, 15, 16, 24, 32].includes(bitsPerPixel)) return false;
  if (18 + idLength > buffer.length) return false;

  return true;
}

export function isCr2(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer[0] === 0x49 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x2a &&
    buffer[3] === 0x00 &&
    ascii(buffer, 8, 2) === 'CR'
  );
}

export function isCr3(buffer: Buffer): boolean {
  return ftypBrands(buffer).some((brand) => brand === 'crx ');
}

export function isOrf(buffer: Buffer): boolean {
  return (
    startsWith(buffer, [0x49, 0x49, 0x52, 0x4f]) || startsWith(buffer, [0x4d, 0x4d, 0x4f, 0x52])
  );
}

export function isRw2(buffer: Buffer): boolean {
  return (
    startsWith(buffer, [0x49, 0x49, 0x55, 0x00]) || startsWith(buffer, [0x4d, 0x4d, 0x55, 0x00])
  );
}

export function isRaf(buffer: Buffer): boolean {
  return startsWith(buffer, [...Buffer.from('FUJIFILMCCD-RAW', 'latin1')]);
}

interface TiffInfo {
  readonly make?: string;
  readonly model?: string;
  readonly dng: boolean;
}

function readTiffInfo(buffer: Buffer): TiffInfo | undefined {
  if (buffer.length < 8) return undefined;

  const little = buffer[0] === 0x49 && buffer[1] === 0x49;
  const big = buffer[0] === 0x4d && buffer[1] === 0x4d;
  if (!little && !big) return undefined;

  const read16 = (offset: number): number =>
    little ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
  const read32 = (offset: number): number =>
    little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);

  // BigTIFF uses magic 43 and a different IFD layout. It is treated as a plain
  // TIFF, not as a RAW candidate.
  if (read16(2) !== 42) return undefined;

  const ifdOffset = read32(4);
  if (ifdOffset < 8 || ifdOffset + 2 > buffer.length) return undefined;

  const count = read16(ifdOffset);
  if (count > 4096) return undefined;

  let make: string | undefined;
  let model: string | undefined;
  let dng = false;

  for (let index = 0; index < count; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    if (entry + 12 > buffer.length) break;

    const tag = read16(entry);
    const type = read16(entry + 2);
    const valueCount = read32(entry + 4);

    if (tag === 50706 || tag === 50707) {
      dng = true;
      continue;
    }

    if (tag !== 271 && tag !== 272) continue;
    if (type !== 2) continue;

    let text: string;
    if (valueCount <= 4) {
      text = buffer.toString('latin1', entry + 8, entry + 8 + valueCount);
    } else {
      const offset = read32(entry + 8);
      if (offset >= buffer.length) continue;
      const end = Math.min(offset + valueCount, buffer.length);
      text = buffer.toString('latin1', offset, end);
    }

    const cleaned = text.replace(/\0.*$/, '').trim();
    if (tag === 271) make = cleaned;
    else model = cleaned;
  }

  return { make, model, dng };
}

function tiffInfo(buffer: Buffer): TiffInfo | undefined {
  if (!isTiff(buffer)) return undefined;
  return readTiffInfo(buffer);
}

export function isDng(buffer: Buffer): boolean {
  return tiffInfo(buffer)?.dng === true;
}

function tiffBrand(buffer: Buffer): string {
  const info = tiffInfo(buffer);
  return `${info?.make ?? ''} ${info?.model ?? ''}`.toUpperCase();
}

export function isNef(buffer: Buffer): boolean {
  if (tiffInfo(buffer)?.dng === true) return false;
  return tiffBrand(buffer).includes('NIKON');
}

export function isArw(buffer: Buffer): boolean {
  if (tiffInfo(buffer)?.dng === true) return false;
  return tiffBrand(buffer).includes('SONY');
}
