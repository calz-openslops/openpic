import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../../config/env.js';
import type { BackgroundRemovalService } from '../../core/background.js';
import type { AnalyticsService } from '../../analytics/analytics-service.js';
import { convertImage } from '../../core/convert.js';
import { AppError, isAppError } from '../../core/errors.js';
import type { ConversionQueue } from '../../jobs/conversion-queue.js';
import type { ApiKeyGuard } from '../api-key-auth.js';
import { CONVERT_BINARY_RESPONSE, CONVERT_MULTIPART_BODY } from '../docs.js';
import { safeBaseName } from '../names.js';
import { parseOptions } from '../options.js';
import { errorResponseSchema } from '../schemas.js';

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

export interface ConvertRoutesOptions {
  readonly config: AppConfig;
  readonly queue: ConversionQueue;
  readonly backgroundRemover?: BackgroundRemovalService;
  readonly analytics?: AnalyticsService;
  readonly apiKeyGuard?: ApiKeyGuard;
}

export const convertRoutes: FastifyPluginAsyncZod<ConvertRoutesOptions> = async (app, options) => {
  app.post(
    '/convert',
    {
      preHandler: options.apiKeyGuard ? [options.apiKeyGuard.authenticate] : [],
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
          401: errorResponseSchema,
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
      const baseTimeout = options.config.limits.conversionTimeoutSeconds;
      const timeoutSeconds = convertOptions.removeBackground
        ? Math.max(baseTimeout, options.config.bgTimeoutSeconds + 10)
        : baseTimeout;

      const result = await options.queue.run(
        () =>
          convertImage(upload.buffer, convertOptions, {
            maxPixels: options.config.limits.maxPixels,
            timeoutSeconds,
            backgroundRemover: options.backgroundRemover,
            backgroundTimeoutSeconds: options.config.bgTimeoutSeconds,
            defaultBackgroundModel: options.config.bgDefaultModel,
          }),
        timeoutSeconds * 1000,
      );

      const filename = `${safeBaseName(upload.filename)}.${result.outputFormat.extension}`;

      options.analytics?.recordConversion(
        options.analytics.contextFromRequest(request, { allowApiClients: true }),
        {
          inputFormat: result.inputFormat.id,
          outputFormat: result.outputFormat.id,
          inputBytes: result.inputBytes,
          outputBytes: result.outputBytes,
          width: result.width,
          height: result.height,
          durationMs: result.durationMs,
          source: 'single',
          ...(convertOptions.removeBackground
            ? { backgroundModel: convertOptions.backgroundModel ?? options.config.bgDefaultModel }
            : {}),
        },
      );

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

export { CONVERT_BINARY_RESPONSE, CONVERT_MULTIPART_BODY };
