import {
  isArw,
  isAvif,
  isBmp,
  isCr2,
  isCr3,
  isDds,
  isDng,
  isGif,
  isHeic,
  isIco,
  isJp2,
  isJxl,
  isNef,
  isOrf,
  isPcx,
  isPnm,
  isPsd,
  isRaf,
  isRw2,
  isSvg,
  isTga,
  isTiff,
  isWebp,
  isXpm,
  startsWith,
} from './magic.js';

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
  readonly supportsMultiSize: boolean;
  readonly iconSizes?: readonly number[];
  readonly defaultSizes?: readonly number[];
  /** ImageMagick coder name when it differs from the upper-case id. */
  readonly coder?: string;
  readonly notes?: string;
  readonly matches?: (buffer: Buffer) => boolean;
}

export const DEFAULT_ICON_SIZES = [16, 32, 48, 64, 128, 256] as const;
export const ICO_MAX_SIZE = 256;
export const ICNS_SIZES = [16, 32, 64, 128, 256, 512, 1024] as const;
export const ICNS_DEFAULT_SIZES = [16, 32, 64, 128, 256] as const;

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
  supportsMultiSize: false,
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
  supportsMultiSize: false,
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
  supportsMultiSize: false,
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
  supportsMultiSize: false,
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
  supportsMultiSize: false,
  notes: 'Animated GIF to GIF/WebP keeps every frame; other outputs use the first frame.',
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
  supportsMultiSize: false,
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
  supportsMultiSize: false,
  notes: 'Input only. Sanitized and rasterized; SVG is never returned.',
  matches: isSvg,
};

const HEIC: FormatSpec = {
  id: 'heic',
  label: 'HEIC/HEIF',
  extensions: ['heic', 'heif', 'hif'],
  extension: 'heic',
  mime: 'image/heic',
  engine: 'imagemagick',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'HEIC',
  notes: 'Input only. Decoded with ImageMagick and libheif.',
  matches: isHeic,
};

const BMP: FormatSpec = {
  id: 'bmp',
  label: 'BMP',
  extensions: ['bmp', 'dib'],
  extension: 'bmp',
  mime: 'image/bmp',
  engine: 'imagemagick',
  canRead: true,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: true,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'BMP',
  matches: isBmp,
};

const TGA: FormatSpec = {
  id: 'tga',
  label: 'TGA',
  extensions: ['tga', 'targa'],
  extension: 'tga',
  mime: 'image/x-tga',
  engine: 'imagemagick',
  canRead: true,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: true,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'TGA',
  matches: isTga,
};

const ICO: FormatSpec = {
  id: 'ico',
  label: 'ICO',
  extensions: ['ico'],
  extension: 'ico',
  mime: 'image/x-icon',
  engine: 'imagemagick',
  canRead: true,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: true,
  supportsAlpha: true,
  supportsMultiSize: true,
  iconSizes: DEFAULT_ICON_SIZES,
  defaultSizes: DEFAULT_ICON_SIZES,
  coder: 'ICO',
  notes: 'Multi-size icon bundle written by openpic.',
  matches: isIco,
};

const ICNS: FormatSpec = {
  id: 'icns',
  label: 'ICNS',
  extensions: ['icns'],
  extension: 'icns',
  mime: 'image/icns',
  engine: 'imagemagick',
  canRead: false,
  canWrite: true,
  supportsQuality: false,
  supportsLossless: true,
  supportsAlpha: true,
  supportsMultiSize: true,
  iconSizes: ICNS_SIZES,
  defaultSizes: ICNS_DEFAULT_SIZES,
  notes: 'Apple icon bundle written by openpic. Sizes 16, 32, 64, 128, 256, 512 and 1024.',
};

const JXL: FormatSpec = {
  id: 'jxl',
  label: 'JPEG XL',
  extensions: ['jxl'],
  extension: 'jxl',
  mime: 'image/jxl',
  engine: 'imagemagick',
  canRead: true,
  canWrite: true,
  supportsQuality: true,
  supportsLossless: true,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'JXL',
  matches: isJxl,
};

const JP2: FormatSpec = {
  id: 'jp2',
  label: 'JPEG 2000',
  extensions: ['jp2', 'j2k', 'jpf', 'jpx'],
  extension: 'jp2',
  mime: 'image/jp2',
  engine: 'imagemagick',
  canRead: true,
  canWrite: true,
  supportsQuality: true,
  supportsLossless: true,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'JP2',
  matches: isJp2,
};

const PSD: FormatSpec = {
  id: 'psd',
  label: 'PSD',
  extensions: ['psd', 'psb'],
  extension: 'psd',
  mime: 'image/vnd.adobe.photoshop',
  engine: 'imagemagick',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'PSD',
  notes: 'Input only. The flattened composite image is used.',
  matches: isPsd,
};

const DDS: FormatSpec = {
  id: 'dds',
  label: 'DDS',
  extensions: ['dds'],
  extension: 'dds',
  mime: 'image/vnd-ms.dds',
  engine: 'imagemagick',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'DDS',
  notes: 'Input only.',
  matches: isDds,
};

const PCX: FormatSpec = {
  id: 'pcx',
  label: 'PCX',
  extensions: ['pcx'],
  extension: 'pcx',
  mime: 'image/x-pcx',
  engine: 'imagemagick',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: false,
  supportsMultiSize: false,
  coder: 'PCX',
  notes: 'Input only.',
  matches: isPcx,
};

const PNM: FormatSpec = {
  id: 'pnm',
  label: 'PNM',
  extensions: ['pnm', 'ppm', 'pgm', 'pbm'],
  extension: 'pnm',
  mime: 'image/x-portable-anymap',
  engine: 'imagemagick',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: false,
  supportsMultiSize: false,
  coder: 'PNM',
  notes: 'Input only. PBM, PGM, PPM and PNM are accepted.',
  matches: isPnm,
};

const XPM: FormatSpec = {
  id: 'xpm',
  label: 'XPM',
  extensions: ['xpm'],
  extension: 'xpm',
  mime: 'image/x-xpixmap',
  engine: 'imagemagick',
  canRead: true,
  canWrite: false,
  supportsQuality: false,
  supportsLossless: false,
  supportsAlpha: true,
  supportsMultiSize: false,
  coder: 'XPM',
  notes: 'Input only.',
  matches: isXpm,
};

function rawFormat(
  id: string,
  label: string,
  extensions: readonly string[],
  mime: string,
  matches: (buffer: Buffer) => boolean,
): FormatSpec {
  return {
    id,
    label,
    extensions,
    extension: extensions[0] ?? id,
    mime,
    engine: 'raw',
    canRead: true,
    canWrite: false,
    supportsQuality: false,
    supportsLossless: false,
    supportsAlpha: false,
    supportsMultiSize: false,
    coder: id.toUpperCase(),
    notes: 'Camera RAW input. Decoded with ImageMagick and libraw.',
    matches,
  };
}

const DNG = rawFormat('dng', 'DNG', ['dng'], 'image/x-adobe-dng', isDng);
const CR2 = rawFormat('cr2', 'CR2', ['cr2'], 'image/x-canon-cr2', isCr2);
const CR3 = rawFormat('cr3', 'CR3', ['cr3'], 'image/x-canon-cr3', isCr3);
const NEF = rawFormat('nef', 'NEF', ['nef'], 'image/x-nikon-nef', isNef);
const ARW = rawFormat('arw', 'ARW', ['arw', 'srf', 'sr2'], 'image/x-sony-arw', isArw);
const ORF = rawFormat('orf', 'ORF', ['orf'], 'image/x-olympus-orf', isOrf);
const RW2 = rawFormat('rw2', 'RW2', ['rw2'], 'image/x-panasonic-rw2', isRw2);
const RAF = rawFormat('raf', 'RAF', ['raf'], 'image/x-fujifilm-raf', isRaf);

// Output order drives the UI dropdown. Keep the most useful formats first.
const FORMATS: readonly FormatSpec[] = [
  WEBP,
  AVIF,
  JPEG,
  PNG,
  GIF,
  TIFF,
  HEIC,
  BMP,
  ICO,
  ICNS,
  JXL,
  JP2,
  TGA,
  SVG,
  PSD,
  DDS,
  PCX,
  PNM,
  XPM,
  DNG,
  CR2,
  CR3,
  NEF,
  ARW,
  ORF,
  RW2,
  RAF,
];

// TIFF-based RAW formats must be checked before the generic TIFF signature.
// TGA has only a weak header, so it is checked last.
const DETECTION_ORDER: readonly FormatSpec[] = [
  WEBP,
  AVIF,
  JPEG,
  PNG,
  GIF,
  SVG,
  HEIC,
  BMP,
  ICO,
  JXL,
  JP2,
  PSD,
  DDS,
  PCX,
  PNM,
  XPM,
  CR2,
  CR3,
  ORF,
  RW2,
  RAF,
  DNG,
  NEF,
  ARW,
  TIFF,
  TGA,
];

export function listInputFormats(): readonly FormatSpec[] {
  return FORMATS.filter((format) => format.canRead);
}

export function listOutputFormats(): readonly FormatSpec[] {
  return FORMATS.filter((format) => format.canWrite);
}

export function detectFormat(buffer: Buffer): FormatSpec | undefined {
  return DETECTION_ORDER.find(
    (format) => format.canRead && format.matches !== undefined && format.matches(buffer),
  );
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
