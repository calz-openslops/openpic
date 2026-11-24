export type Engine = 'sharp' | 'imagemagick' | 'raw';

export interface FormatSpec {
  readonly id: string;
  readonly label: string;
  readonly extensions: readonly string[];
  readonly extension: string;
  readonly mime: string;
  readonly engine: Engine;
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly supportsQuality: boolean;
  readonly supportsLossless: boolean;
  readonly supportsAlpha: boolean;
  readonly notes?: string;
  readonly matches: (buffer: Buffer) => boolean;
}

function ascii(buffer: Buffer, offset: number, length: number): string {
  return buffer.toString('latin1', offset, offset + length);
}

function startsWith(buffer: Buffer, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

function isWebp(buffer: Buffer): boolean {
  return buffer.length >= 12 && ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 4) === 'WEBP';
}

function isGif(buffer: Buffer): boolean {
  const signature = ascii(buffer, 0, 6);
  return signature === 'GIF87a' || signature === 'GIF89a';
}

function isTiff(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  if (buffer[0] === 0x49 && buffer[1] === 0x49) {
    return (buffer[2] === 0x2a && buffer[3] === 0x00) || (buffer[2] === 0x2b && buffer[3] === 0x00);
  }
  if (buffer[0] === 0x4d && buffer[1] === 0x4d) {
    return (buffer[2] === 0x00 && buffer[3] === 0x2a) || (buffer[2] === 0x00 && buffer[3] === 0x2b);
  }
  return false;
}

function isAvif(buffer: Buffer): boolean {
  if (buffer.length < 16 || ascii(buffer, 4, 4) !== 'ftyp') return false;

  const declaredSize = buffer.readUInt32BE(0);
  const boxEnd = Math.min(declaredSize >= 16 ? declaredSize : buffer.length, buffer.length, 4096);

  // The major brand is at offset 8 and the compatible brands follow the
  // 4-byte minor version field. AVIF files may use "mif1" as the major brand
  // and list "avif"/"avis" as a compatible brand.
  for (let offset = 8; offset + 4 <= boxEnd; offset += 4) {
    const brand = ascii(buffer, offset, 4);
    if (brand === 'avif' || brand === 'avis') return true;
  }

  return false;
}

function isSvg(buffer: Buffer): boolean {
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

const JPEG: FormatSpec = {
  id: 'jpeg',
  label: 'JPEG',
  extensions: ['jpg', 'jpeg', 'jpe'],
  extension: 'jpg',
  mime: 'image/jpeg',
  engine: 'sharp',
  canRead: true,
  canWrite: true,
  supportsQuality: true,
  supportsLossless: false,
  supportsAlpha: false,
  matches: (buffer) => startsWith(buffer, [0xff, 0xd8, 0xff]),
};

const PNG: FormatSpec = {
  id: 'png',
  label: 'PNG',
  extensions: ['png'],
  extension: 'png',
  mime: 'image/png',
  engine: 'sharp',
  canRead: true,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: true,
  supportsAlpha: true,
  matches: (buffer) => startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
};

const WEBP: FormatSpec = {
  id: 'webp',
  label: 'WebP',
  extensions: ['webp'],
  extension: 'webp',
  mime: 'image/webp',
  engine: 'sharp',
  canRead: true,
  canWrite: true,
  supportsQuality: true,
  supportsLossless: true,
  supportsAlpha: true,
  matches: isWebp,
};

const AVIF: FormatSpec = {
  id: 'avif',
  label: 'AVIF',
  extensions: ['avif'],
  extension: 'avif',
  mime: 'image/avif',
  engine: 'sharp',
  canRead: true,
  canWrite: true,
  supportsQuality: true,
  supportsLossless: true,
  supportsAlpha: true,
  matches: isAvif,
};

const GIF: FormatSpec = {
  id: 'gif',
  label: 'GIF',
  extensions: ['gif'],
  extension: 'gif',
  mime: 'image/gif',
  engine: 'sharp',
  canRead: true,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: true,
  notes: 'Phase 1 encodes the first frame only.',
  matches: isGif,
};

const TIFF: FormatSpec = {
  id: 'tiff',
  label: 'TIFF',
  extensions: ['tif', 'tiff'],
  extension: 'tiff',
  mime: 'image/tiff',
  engine: 'sharp',
  canRead: true,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: true,
  supportsAlpha: true,
  matches: isTiff,
};

const SVG: FormatSpec = {
  id: 'svg',
  label: 'SVG',
  extensions: ['svg'],
  extension: 'svg',
  mime: 'image/svg+xml',
  engine: 'sharp',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: true,
  notes: 'Input only. Sanitized and rasterized; SVG is never returned.',
  matches: isSvg,
};

// Output order drives the UI dropdown. Keep the most useful formats first.
const FORMATS: readonly FormatSpec[] = [WEBP, AVIF, JPEG, PNG, GIF, TIFF, SVG];

export function listInputFormats(): readonly FormatSpec[] {
  return FORMATS.filter((format) => format.canRead);
}

export function listOutputFormats(): readonly FormatSpec[] {
  return FORMATS.filter((format) => format.canWrite);
}

export function detectFormat(buffer: Buffer): FormatSpec | undefined {
  return FORMATS.find((format) => format.canRead && format.matches(buffer));
}

export function resolveFormat(value: string): FormatSpec | undefined {
  const normalized = value.trim().toLowerCase().replace(/^\./, '');
  return FORMATS.find(
    (format) =>
      format.id === normalized ||
      format.mime.toLowerCase() === normalized ||
      format.extensions.includes(normalized),
  );
}
