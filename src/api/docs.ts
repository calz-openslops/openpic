import { BACKGROUND_MODELS } from '../core/background.js';
import { listOutputFormats } from '../core/formats.js';
import { FITS } from '../core/resize.js';

const outputFormatIds = listOutputFormats().map((format) => format.id);

const commonProperties = {
  format: {
    type: 'string',
    enum: outputFormatIds,
    default: 'webp',
  },
  quality: { type: 'integer', minimum: 1, maximum: 100, default: 82 },
  lossless: { type: 'boolean', default: false },
  width: { type: 'integer', minimum: 1, maximum: 50_000 },
  height: { type: 'integer', minimum: 1, maximum: 50_000 },
  percentage: { type: 'number', minimum: 1, maximum: 1_000 },
  longestEdge: { type: 'integer', minimum: 1, maximum: 50_000 },
  fit: {
    type: 'string',
    enum: [...FITS],
    default: 'inside',
  },
  withoutEnlargement: { type: 'boolean', default: true },
  background: {
    type: 'string',
    default: '#ffffff',
    description: 'Hex color used when flattening transparency for JPEG output.',
  },
  autoOrient: { type: 'boolean', default: true },
  keepMetadata: { type: 'boolean', default: false },
  sizes: {
    type: 'string',
    description:
      'Comma-separated icon sizes for ICO/ICNS output. Defaults to 16,32,48,64,128,256 for ICO and 16,32,64,128,256 for ICNS.',
    example: '16,32,48,64,128,256',
  },
  removeBackground: {
    type: 'boolean',
    default: false,
    description: 'Remove the background with the configured sidecar model.',
  },
  backgroundMode: {
    type: 'string',
    enum: ['transparent', 'solid', 'blur'],
    default: 'transparent',
    description:
      'How to render the removed background: transparent, a solid color, or a blurred copy of the original.',
  },
  backgroundModel: {
    type: 'string',
    enum: [...BACKGROUND_MODELS],
    description: 'Background-removal model. Defaults to the server default.',
  },
  alphaMatting: {
    type: 'boolean',
    default: false,
    description:
      'Refine fine foreground edges (such as hair or fur) with closed-form alpha matting. Slower on large images.',
  },
  preset: {
    type: 'string',
    enum: ['store-product', 'web-optimize', 'icon-pack', 'thumbnail'],
    description: 'Apply a built-in option bundle. Explicit fields override the preset.',
  },
} as const;

export const CONVERT_MULTIPART_BODY = {
  type: 'object',
  required: ['file'],
  properties: {
    file: {
      type: 'string',
      format: 'binary',
      description: 'Image file to convert. The format is detected from magic bytes.',
    },
    ...commonProperties,
  },
} as const;

export const BATCH_MULTIPART_BODY = {
  type: 'object',
  required: ['files'],
  properties: {
    files: {
      type: 'array',
      items: { type: 'string', format: 'binary' },
      description: 'One or more image files. The form field name must be "files".',
    },
    fileOptions: {
      type: 'string',
      description:
        'Optional JSON array of per-file option overrides, in the same order as the files.',
    },
    ...commonProperties,
  },
} as const;

export const CONVERT_BINARY_RESPONSE = {
  description: 'The converted image bytes. The Content-Type is the selected output format.',
  content: {
    'application/octet-stream': {
      schema: { type: 'string', format: 'binary' },
    },
  },
} as const;

export const ZIP_RESPONSE = {
  description: 'ZIP archive containing the completed files in the batch.',
  content: {
    'application/zip': {
      schema: { type: 'string', format: 'binary' },
    },
  },
} as const;
