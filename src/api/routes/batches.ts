import { randomBytes } from 'node:crypto';
import { ZipArchive } from 'archiver';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../../config/env.js';
import { detectFormat, resolveFormat } from '../../core/formats.js';
import { AppError, isAppError } from '../../core/errors.js';
import type { StorageDriver } from '../../storage/storage.js';
import type { AnalyticsService } from '../../analytics/analytics-service.js';
import type { BatchService, BatchUploadFile } from '../../jobs/batch-service.js';
import type { ApiKeyGuard } from '../api-key-auth.js';
import { safeBaseName, safeDisplayName, uniqueDownloadName } from '../names.js';
import { parseOptionOverrides, parseOptions } from '../options.js';
import { errorResponseSchema } from '../schemas.js';

const batchViewSchema = z.object({
  id: z.string(),
  status: z.enum(['queued', 'processing', 'completed', 'partial', 'failed', 'expired']),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastCompletedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  expiresInSeconds: z.number().int().nonnegative().nullable(),
  totalFiles: z.number().int().nonnegative(),
  completedFiles: z.number().int().nonnegative(),
  failedFiles: z.number().int().nonnegative(),
  pendingFiles: z.number().int().nonnegative(),
  zipUrl: z.string().nullable(),
  files: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      status: z.enum(['queued', 'processing', 'completed', 'failed', 'expired']),
      inputFormat: z.string().nullable(),
      outputFormat: z.string().nullable(),
      inputBytes: z.number().int().nonnegative(),
      outputBytes: z.number().int().nonnegative().nullable(),
      width: z.number().int().nonnegative().nullable(),
      height: z.number().int().nonnegative().nullable(),
      error: z
        .object({
          code: z.string(),
          message: z.string(),
        })
        .nullable(),
      downloadUrl: z.string().nullable(),
      createdAt: z.string(),
      completedAt: z.string().nullable(),
    }),
  ),
});

const idParams = z.object({ id: z.string().regex(/^[a-f0-9]{32}$/) });
const fileParams = z.object({ id: z.string().regex(/^[a-f0-9]{32}$/) });
const downloadQuery = z.object({
  download: z.preprocess((value) => value === '1' || value === 'true', z.boolean().default(false)),
});

interface StagedFile {
  readonly fileId: string;
  readonly name: string;
  readonly inputStorageKey: string | null;
  readonly inputFormat: string | null;
  readonly inputBytes: number;
  readonly status: 'queued' | 'failed';
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

interface ParsedBatch {
  readonly batchId: string;
  readonly stagePrefix: string;
  readonly fields: Record<string, string>;
  readonly files: StagedFile[];
}

function newId(): string {
  return randomBytes(16).toString('hex');
}

function multipartErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

function multipartError(error: unknown): never {
  if (isAppError(error)) throw error;

  switch (multipartErrorCode(error)) {
    case 'FST_REQ_FILE_TOO_LARGE':
      throw new AppError('PAYLOAD_TOO_LARGE', 'An uploaded file is too large', 413);
    case 'FST_FILES_LIMIT':
      throw new AppError('VALIDATION_ERROR', 'The batch contains too many files', 400);
    case 'FST_PARTS_LIMIT':
    case 'FST_FIELDS_LIMIT':
      throw new AppError('VALIDATION_ERROR', 'Too many multipart fields', 400);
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

async function parseBatch(
  request: FastifyRequest,
  storage: StorageDriver,
  maxFiles: number,
): Promise<ParsedBatch> {
  const batchId = newId();
  const stagePrefix = `uploads/${batchId}`;
  const fields: Record<string, string> = {};
  const files: StagedFile[] = [];

  try {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'files') {
          await part.toBuffer();
          throw new AppError(
            'VALIDATION_ERROR',
            'Batch files must use the form field name "files"',
            400,
          );
        }
        if (files.length >= maxFiles) {
          await part.toBuffer();
          throw new AppError(
            'VALIDATION_ERROR',
            `A batch can contain at most ${maxFiles} files`,
            400,
          );
        }

        const fileId = newId();
        const inputStorageKey = `${stagePrefix}/${fileId}`;
        const inputBytes = await storage.writeStream(inputStorageKey, part.file);
        if (part.file.truncated) {
          throw new AppError('PAYLOAD_TOO_LARGE', 'An uploaded file is too large', 413);
        }

        const head = await storage.readHead(inputStorageKey, 8192);
        const format = detectFormat(head);
        const name = safeDisplayName(part.filename ?? '');

        if (!format) {
          await storage.remove(inputStorageKey);
          files.push({
            fileId,
            name: name === 'image' ? `image-${files.length + 1}` : name,
            inputStorageKey: null,
            inputFormat: null,
            inputBytes,
            status: 'failed',
            errorCode: 'UNSUPPORTED_FORMAT',
            errorMessage: 'Unsupported or unrecognized image format',
          });
          continue;
        }

        files.push({
          fileId,
          name: name === 'image' ? `image-${files.length + 1}` : name,
          inputStorageKey,
          inputFormat: format.id,
          inputBytes,
          status: 'queued',
        });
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
    await storage.removePrefix(stagePrefix).catch(() => undefined);
    multipartError(error);
  }

  if (files.length === 0) {
    await storage.removePrefix(stagePrefix).catch(() => undefined);
    throw new AppError('VALIDATION_ERROR', 'At least one file is required', 400);
  }

  return { batchId, stagePrefix, fields, files };
}

function parseFileOptions(raw: string | undefined, count: number): Record<string, string>[] {
  if (raw === undefined || raw === '') {
    return Array.from({ length: count }, () => ({}));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'fileOptions must be valid JSON', 400);
  }

  if (!Array.isArray(parsed) || parsed.length !== count) {
    throw new AppError(
      'VALIDATION_ERROR',
      'fileOptions must be an array with one entry per file',
      400,
    );
  }

  return parsed.map((entry) => parseOptionOverrides(entry));
}

function isExpired(expiresAt: string | number | null, status: string): boolean {
  const expires =
    expiresAt === null ? null : typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt;
  return status === 'expired' || (expires !== null && expires <= Date.now());
}

export interface BatchRoutesOptions {
  readonly config: AppConfig;
  readonly batchService: BatchService;
  readonly storage: StorageDriver;
  readonly logger: FastifyBaseLogger;
  readonly analytics?: AnalyticsService;
  readonly apiKeyGuard?: ApiKeyGuard;
}

export const batchRoutes: FastifyPluginAsyncZod<BatchRoutesOptions> = async (app, options) => {
  const preHandler = options.apiKeyGuard ? [options.apiKeyGuard.authenticate] : [];

  app.post(
    '/batches',
    {
      preHandler,
      schema: {
        tags: ['batches'],
        summary: 'Create an asynchronous batch conversion job',
        description:
          'Uploads one or more images and returns a batch ID. Files are converted ' +
          'asynchronously; poll the batch endpoint for progress. Results are retained ' +
          'for RETENTION_HOURS after the last file completes.',
        consumes: ['multipart/form-data'],
        response: {
          202: batchViewSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          413: errorResponseSchema,
          415: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request, reply: FastifyReply) => {
      const parsed = await parseBatch(
        request,
        options.storage,
        options.config.limits.maxFilesPerBatch,
      );
      let created = false;

      try {
        const commonFields = { ...parsed.fields };
        const rawFileOptions = commonFields.fileOptions;
        delete commonFields.fileOptions;

        const commonOptions = parseOptions(commonFields);
        const overrides = parseFileOptions(rawFileOptions, parsed.files.length);

        const uploads: BatchUploadFile[] = parsed.files.map((file, index) => ({
          fileId: file.fileId,
          name: file.name,
          inputStorageKey: file.inputStorageKey,
          inputFormat: file.inputFormat,
          inputBytes: file.inputBytes,
          status: file.status,
          ...(file.errorCode === undefined ? {} : { errorCode: file.errorCode }),
          ...(file.errorMessage === undefined ? {} : { errorMessage: file.errorMessage }),
          options: parseOptions(commonFields, overrides[index] ?? {}),
        }));

        const analyticsContext = options.analytics?.contextFromRequest(request, {
          allowApiClients: true,
        });
        const batch = options.batchService.createBatch(
          { batchId: parsed.batchId, files: uploads },
          analyticsContext,
        );
        created = true;
        const view = options.batchService.getBatchView(batch.id);

        request.log.info(
          {
            batchId: batch.id,
            totalFiles: batch.totalFiles,
            failedFiles: batch.failedFiles,
            commonFormat: commonOptions.format,
          },
          'batch created',
        );

        return reply.code(202).header('Location', `/api/v1/batches/${batch.id}`).send(view);
      } catch (error) {
        if (!created) {
          await options.storage.removePrefix(parsed.stagePrefix).catch((cleanupError: unknown) => {
            options.logger.error(
              { err: cleanupError, batchId: parsed.batchId },
              'failed to clean up rejected batch upload',
            );
          });
        }
        throw error;
      }
    },
  );

  app.get(
    '/batches/:id',
    {
      preHandler,
      schema: {
        tags: ['batches'],
        summary: 'Get batch status and per-file results',
        params: idParams,
        response: {
          200: batchViewSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      const view = options.batchService.getBatchView(id);
      if (!view) {
        throw new AppError('NOT_FOUND', 'Batch not found', 404);
      }
      return view;
    },
  );

  app.get(
    '/batches/:id/download',
    {
      preHandler,
      schema: {
        tags: ['batches'],
        summary: 'Download the completed files in a batch as a ZIP',
        params: idParams,
        response: {
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
          410: errorResponseSchema,
        },
      },
    },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const view = options.batchService.getBatchView(id);
      if (!view) throw new AppError('NOT_FOUND', 'Batch not found', 404);
      if (isExpired(view.expiresAt, view.status)) {
        throw new AppError('BATCH_EXPIRED', 'This batch has expired', 410);
      }

      const files = options.batchService
        .listFiles(id)
        .filter((file) => file.status === 'completed' && file.outputStorageKey !== null);
      const available: Array<{ name: string; key: string; format: string }> = [];

      for (const file of files) {
        if (!file.outputStorageKey) continue;
        const info = await options.storage.stat(file.outputStorageKey);
        if (!info) continue;
        const format = resolveFormat(file.outputFormat ?? '');
        available.push({
          name: file.name,
          key: file.outputStorageKey,
          format: format?.extension ?? 'bin',
        });
      }

      if (available.length === 0) {
        throw new AppError('NO_RESULTS', 'This batch has no completed results', 409);
      }

      const archive = new ZipArchive({ zlib: { level: 9 } });
      archive.on('error', (error: Error) => {
        request.log.error({ err: error, batchId: id }, 'batch ZIP archive failed');
      });

      reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', `attachment; filename="openpic-${id}.zip"`)
        .header('Cache-Control', 'no-store');

      reply.send(archive);

      const used = new Set<string>();
      for (const file of available) {
        const name = uniqueDownloadName(file.name, file.format, used);
        archive.append(options.storage.createReadStream(file.key), { name });
      }

      await archive.finalize();
    },
  );

  app.get(
    '/files/:id',
    {
      preHandler,
      schema: {
        tags: ['files'],
        summary: 'Download one completed result',
        params: fileParams,
        querystring: downloadQuery,
        response: {
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
          410: errorResponseSchema,
        },
      },
    },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const { download } = request.query as { download: boolean };
      const record = options.batchService.getFileWithBatch(id);
      if (!record) throw new AppError('NOT_FOUND', 'File not found', 404);

      if (
        isExpired(record.batch.expiresAt, record.batch.status) ||
        record.file.status === 'expired'
      ) {
        throw new AppError('FILE_EXPIRED', 'This file has expired', 410);
      }
      if (record.file.status === 'failed') {
        throw new AppError(
          'FILE_FAILED',
          record.file.errorMessage ?? 'This file could not be converted',
          409,
        );
      }
      if (record.file.status !== 'completed' || !record.file.outputStorageKey) {
        throw new AppError('FILE_NOT_READY', 'This file is not ready yet', 409);
      }

      const info = await options.storage.stat(record.file.outputStorageKey);
      if (!info) {
        throw new AppError('FILE_EXPIRED', 'This file is no longer available', 410);
      }

      const format = resolveFormat(record.file.outputFormat ?? '');
      const extension = format?.extension ?? 'bin';
      const filename = `${safeBaseName(record.file.name)}.${extension}`;
      const disposition = download ? 'attachment' : 'inline';

      reply
        .header('Content-Type', format?.mime ?? 'application/octet-stream')
        .header('Content-Length', String(info.size))
        .header('Content-Disposition', `${disposition}; filename="${filename}"`)
        .header('Cache-Control', 'no-store')
        .header('X-Openpic-Output-Format', record.file.outputFormat ?? '')
        .header('X-Openpic-Output-Bytes', String(record.file.outputBytes ?? info.size));

      if (record.file.outputWidth !== null) {
        reply.header('X-Openpic-Output-Width', String(record.file.outputWidth));
      }
      if (record.file.outputHeight !== null) {
        reply.header('X-Openpic-Output-Height', String(record.file.outputHeight));
      }

      return reply.send(options.storage.createReadStream(record.file.outputStorageKey));
    },
  );
};
