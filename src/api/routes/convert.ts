import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../../config/env.js';
import { convertImage, type ConvertOptions } from '../../core/convert.js';
import { AppError, isAppError } from '../../core/errors.js';
import { listOutputFormats } from '../../core/formats.js';
import { FITS } from '../../core/resize.js';
import type { ConversionQueue } from '../../jobs/conversion-queue.js';
import { errorResponseSchema } from '../schemas.js';

const emptyToUndefined = (value: unknown): unknown =>
  value === undefined || value === '' ? undefined : value;

const booleanField = z.preprocess((value) => {
  if (value === undefined || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

const optionalDimension = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1).max(50_000).optional(),
);

const optionalPercentage = z.preprocess(
  emptyToUndefined,
  z.coerce.number().min(1).max(1_000).optional(),
);

const convertFieldsSchema = z
  .object({
    format: z.preprocess(emptyToUndefined, z.string().trim().min(1).default('webp')),
    quality: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(82)),
    lossless: booleanField.default(false),
    width: optionalDimension,
    height: optionalDimension,
    percentage: optionalPercentage,
    longestEdge: optionalDimension,
    fit: z.preprocess(
      emptyToUndefined,
      z.enum(['cover', 'contain', 'inside', 'fill', 'outside']).default('inside'),
    ),
    withoutEnlargement: booleanField.default(true),
    background: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .regex(/^#[0-9a-f]{3}([0-9a-f]{3})?$/i, 'Use a hex color such as #ffffff')
        .default('#ffffff'),
    ),
    autoOrient: booleanField.default(true),
    keepMetadata: booleanField.default(false),
  })
  .strict()
  .superRefine((value, context) => {
    const modes = [
      value.width !== undefined || value.height !== undefined,
      value.percentage !== undefined,
      value.longestEdge !== undefined,
    ].filter(Boolean).length;

    if (modes > 1) {
      context.addIssue({
        code: 'custom',
        message: 'Use only one resize mode: width/height, percentage, or longestEdge',
        path: ['percentage'],
      });
    }
  });

type ConvertFields = z.infer<typeof convertFieldsSchema>;

interface ParsedUpload {
  readonly buffer: Buffer;
  readonly filename: string;
  readonly fields: Record<string, string>;
}

function multipartErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

async function parseUpload(request: FastifyRequest): Promise<ParsedUpload> {
  const fields: Record<string, string> = {};
  let file: { buffer: Buffer; filename: string } | undefined;

  try {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file') {
          await part.toBuffer();
          throw new AppError(
            'VALIDATION_ERROR',
            'The file must use the form field name "file"',
            400,
          );
        }
        if (file) {
          await part.toBuffer();
          throw new AppError('VALIDATION_ERROR', 'Only one file is allowed', 400);
        }

        file = {
          buffer: await part.toBuffer(),
          filename: part.filename ?? '',
        };
        continue;
      }

      if (part.valueTruncated) {
        throw new AppError('VALIDATION_ERROR', 'A form field is too large', 400);
      }
      if (part.fieldname in fields) {
        throw new AppError(
          'VALIDATION_ERROR',
          `The form field "${part.fieldname}" was provided more than once`,
          400,
        );
      }
      fields[part.fieldname] = String(part.value ?? '');
    }
  } catch (error) {
    if (isAppError(error)) throw error;

    switch (multipartErrorCode(error)) {
      case 'FST_REQ_FILE_TOO_LARGE':
        throw new AppError('PAYLOAD_TOO_LARGE', 'The uploaded file is too large', 413);
      case 'FST_FILES_LIMIT':
        throw new AppError('VALIDATION_ERROR', 'Only one file is allowed', 400);
      case 'FST_PARTS_LIMIT':
      case 'FST_FIELDS_LIMIT':
        throw new AppError('VALIDATION_ERROR', 'Too many multipart form fields', 400);
      case 'FST_INVALID_MULTIPART_CONTENT_TYPE':
        throw new AppError(
          'UNSUPPORTED_MEDIA_TYPE',
          'Use multipart/form-data for this endpoint',
          415,
        );
      default:
        throw error;
    }
  }

  if (!file) {
    throw new AppError('VALIDATION_ERROR', 'A file field named "file" is required', 400);
  }
  if (file.buffer.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'The uploaded file is empty', 400);
  }

  return { buffer: file.buffer, filename: file.filename, fields };
}

function safeBaseName(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? '';
  const withoutExtension = base.replace(/\.[^.]+$/, '');
  const safe = withoutExtension
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80);
  return safe.length > 0 ? safe : 'converted';
}

function parseOptions(fields: Record<string, string>): ConvertOptions {
  const parsed = convertFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', 'Invalid conversion options', 400, parsed.error.issues);
  }

  return parsed.data satisfies ConvertFields;
}

export interface ConvertRoutesOptions {
  readonly config: AppConfig;
  readonly queue: ConversionQueue;
}

export const CONVERT_MULTIPART_BODY = {
  type: 'object',
  required: ['file'],
  properties: {
    file: {
      type: 'string',
      format: 'binary',
      description: 'Image file to convert. The format is detected from magic bytes.',
    },
    format: {
      type: 'string',
      enum: listOutputFormats().map((format) => format.id),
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

export const convertRoutes: FastifyPluginAsyncZod<ConvertRoutesOptions> = async (app, options) => {
  app.post(
    '/convert',
    {
      schema: {
        tags: ['conversion'],
        summary: 'Convert a single image',
        description:
          'Synchronously converts one image and streams the result. Nothing is persisted. ' +
          'The output format is detected from the uploaded bytes, not the filename. ' +
          'Size, pixel, timeout and concurrency limits apply.',
        consumes: ['multipart/form-data'],
        response: {
          400: errorResponseSchema,
          413: errorResponseSchema,
          415: errorResponseSchema,
          422: errorResponseSchema,
          500: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply: FastifyReply) => {
      const upload = await parseUpload(request);
      const convertOptions = parseOptions(upload.fields);

      const result = await options.queue.run(
        () =>
          convertImage(upload.buffer, convertOptions, {
            maxPixels: options.config.limits.maxPixels,
          }),
        options.config.limits.conversionTimeoutSeconds * 1000,
      );

      const filename = `${safeBaseName(upload.filename)}.${result.outputFormat.extension}`;

      request.log.info(
        {
          inputFormat: result.inputFormat.id,
          outputFormat: result.outputFormat.id,
          inputBytes: result.inputBytes,
          outputBytes: result.outputBytes,
          width: result.width,
          height: result.height,
          durationMs: result.durationMs,
        },
        'image converted',
      );

      reply
        .header('Content-Type', result.outputFormat.mime)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('Cache-Control', 'no-store')
        .header('X-Openpic-Input-Format', result.inputFormat.id)
        .header('X-Openpic-Output-Format', result.outputFormat.id)
        .header('X-Openpic-Input-Bytes', String(result.inputBytes))
        .header('X-Openpic-Output-Bytes', String(result.outputBytes))
        .header('X-Openpic-Output-Width', String(result.width))
        .header('X-Openpic-Output-Height', String(result.height))
        .header('X-Openpic-Duration-Ms', String(result.durationMs));

      if (result.warnings.length > 0) {
        reply.header('X-Openpic-Warning', result.warnings.join(', '));
      }

      return reply.send(result.data);
    },
  );
};
