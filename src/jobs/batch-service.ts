import type { AppConfig } from '../config/env.js';
import type { AnalyticsService } from '../analytics/analytics-service.js';
import type { AnalyticsContext } from '../analytics/analytics-repository.js';
import type { BackgroundRemovalService } from '../core/background.js';
import { convertImage, type ConvertOptions } from '../core/convert.js';
import { AppError, isAppError } from '../core/errors.js';
import { resolveFormat } from '../core/formats.js';
import type { BatchRepository, FileCompletion } from '../db/batch-repository.js';
import type {
  BatchCounts,
  BatchRecord,
  BatchStatus,
  FileRecord,
  FileWithBatch,
} from '../db/types.js';
import type { StorageDriver } from '../storage/storage.js';
import type { ConversionQueue } from './conversion-queue.js';
import type { JobLogger } from './logger.js';

export interface BatchUploadFile {
  readonly fileId: string;
  readonly name: string;
  readonly inputStorageKey: string | null;
  readonly inputFormat: string | null;
  readonly inputBytes: number;
  readonly status: 'queued' | 'failed';
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly options: ConvertOptions;
}

export interface CreateBatchInput {
  readonly batchId: string;
  readonly files: readonly BatchUploadFile[];
}

export interface BatchFileView {
  readonly id: string;
  readonly name: string;
  readonly status: FileRecord['status'];
  readonly inputFormat: string | null;
  readonly outputFormat: string | null;
  readonly inputBytes: number;
  readonly outputBytes: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly error: { code: string; message: string } | null;
  readonly downloadUrl: string | null;
  readonly createdAt: string;
  readonly completedAt: string | null;
}

export interface BatchView {
  readonly id: string;
  readonly status: BatchStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastCompletedAt: string | null;
  readonly expiresAt: string | null;
  readonly expiresInSeconds: number | null;
  readonly totalFiles: number;
  readonly completedFiles: number;
  readonly failedFiles: number;
  readonly pendingFiles: number;
  readonly zipUrl: string | null;
  readonly files: BatchFileView[];
}

function statusFor(counts: BatchCounts): BatchStatus {
  if (counts.completed === counts.total) return 'completed';
  if (counts.failed === counts.total) return 'failed';
  if (counts.completed + counts.failed === counts.total) return 'partial';
  return counts.processing > 0 ? 'processing' : 'queued';
}

export class BatchService {
  private retentionMs: number;

  constructor(
    private readonly repository: BatchRepository,
    private readonly storage: StorageDriver,
    private readonly queue: ConversionQueue,
    private readonly config: AppConfig,
    private readonly logger: JobLogger,
    private readonly backgroundRemover?: BackgroundRemovalService,
    private readonly analytics?: AnalyticsService,
    initialRetentionHours?: number,
  ) {
    this.retentionMs = (initialRetentionHours ?? config.retentionHours) * 60 * 60 * 1000;
  }

  getRetentionHours(): number {
    return Math.round(this.retentionMs / (60 * 60 * 1000));
  }

  setRetentionHours(hours: number): void {
    this.retentionMs = hours * 60 * 60 * 1000;
  }

  private timeoutFor(options: ConvertOptions): number {
    const base = this.config.limits.conversionTimeoutSeconds;
    const seconds = options.removeBackground
      ? Math.max(base, this.config.bgTimeoutSeconds + 10)
      : base;
    return seconds * 1000;
  }

  createBatch(input: CreateBatchInput, analyticsContext?: AnalyticsContext): BatchRecord {
    const now = Date.now();
    const totalFiles = input.files.length;

    for (const file of input.files) {
      if (!resolveFormat(file.options.format)?.canWrite) {
        throw new AppError(
          'UNSUPPORTED_OUTPUT_FORMAT',
          `Output format "${file.options.format}" is not supported`,
          400,
        );
      }
    }

    const failedFiles = input.files.filter((file) => file.status === 'failed').length;
    const terminalAtCreation = failedFiles === totalFiles;
    const batch: BatchRecord = {
      id: input.batchId,
      status: terminalAtCreation ? 'failed' : 'queued',
      createdAt: now,
      updatedAt: now,
      lastCompletedAt: terminalAtCreation ? now : null,
      expiresAt: terminalAtCreation ? now + this.retentionMs : null,
      totalFiles,
      completedFiles: 0,
      failedFiles,
    };

    const files: FileRecord[] = input.files.map((file, position) => {
      const outputFormat = resolveFormat(file.options.format);
      if (!outputFormat) {
        throw new AppError(
          'UNSUPPORTED_OUTPUT_FORMAT',
          `Output format "${file.options.format}" is not supported`,
          400,
        );
      }

      return {
        id: file.fileId,
        batchId: input.batchId,
        position,
        name: file.name,
        status: file.status,
        inputFormat: file.inputFormat,
        outputFormat: outputFormat.id,
        inputBytes: file.inputBytes,
        outputBytes: null,
        outputWidth: null,
        outputHeight: null,
        optionsJson: JSON.stringify(file.options),
        inputStorageKey: file.inputStorageKey,
        outputStorageKey:
          file.status === 'queued'
            ? `results/${input.batchId}/${file.fileId}.${outputFormat.extension}`
            : null,
        errorCode: file.errorCode ?? null,
        errorMessage: file.errorMessage ?? null,
        createdAt: now,
        updatedAt: now,
        completedAt: file.status === 'failed' ? now : null,
      };
    });

    this.repository.createBatch(batch, files);

    if (analyticsContext) {
      this.analytics?.saveContext(input.batchId, analyticsContext);
    }

    if (!terminalAtCreation) {
      for (const file of files) {
        if (file.status === 'queued') {
          this.enqueue(file.id, this.timeoutFor(JSON.parse(file.optionsJson) as ConvertOptions));
        }
      }
    }

    return this.repository.getBatch(input.batchId) ?? batch;
  }

  async recover(): Promise<void> {
    const now = Date.now();
    const reset = this.repository.resetProcessing(now);
    if (reset > 0) {
      this.logger.info({ files: reset }, 'requeued interrupted batch files');
    }

    for (const batch of this.repository.listBatchesNeedingFinalize()) {
      this.finalizeBatch(batch.id, Date.now());
    }

    const queued = this.repository.listQueuedFiles();
    for (const file of queued) {
      this.enqueue(file.id, this.timeoutFor(JSON.parse(file.optionsJson) as ConvertOptions));
    }
    if (queued.length > 0) {
      this.logger.info({ files: queued.length }, 'recovered queued batch files');
    }
  }

  getBatchView(batchId: string): BatchView | undefined {
    const batch = this.repository.getBatch(batchId);
    if (!batch) return undefined;

    const files = this.repository.listFiles(batchId);
    const now = Date.now();
    const expired =
      batch.status === 'expired' || (batch.expiresAt !== null && batch.expiresAt <= now);
    const pendingFiles = files.filter(
      (file) => file.status === 'queued' || file.status === 'processing',
    ).length;
    const expiresInSeconds =
      batch.expiresAt === null
        ? null
        : expired
          ? 0
          : Math.max(0, Math.floor((batch.expiresAt - now) / 1000));

    return {
      id: batch.id,
      status: batch.status,
      createdAt: new Date(batch.createdAt).toISOString(),
      updatedAt: new Date(batch.updatedAt).toISOString(),
      lastCompletedAt:
        batch.lastCompletedAt === null ? null : new Date(batch.lastCompletedAt).toISOString(),
      expiresAt: batch.expiresAt === null ? null : new Date(batch.expiresAt).toISOString(),
      expiresInSeconds,
      totalFiles: batch.totalFiles,
      completedFiles: batch.completedFiles,
      failedFiles: batch.failedFiles,
      pendingFiles,
      zipUrl: !expired && batch.completedFiles > 0 ? `/api/v1/batches/${batch.id}/download` : null,
      files: files.map((file) => ({
        id: file.id,
        name: file.name,
        status: file.status,
        inputFormat: file.inputFormat,
        outputFormat: file.outputFormat,
        inputBytes: file.inputBytes,
        outputBytes: file.outputBytes,
        width: file.outputWidth,
        height: file.outputHeight,
        error:
          file.errorCode === null
            ? null
            : {
                code: file.errorCode,
                message: file.errorMessage ?? 'Conversion failed',
              },
        downloadUrl:
          !expired && file.status === 'completed' && file.outputStorageKey !== null
            ? `/api/v1/files/${file.id}`
            : null,
        createdAt: new Date(file.createdAt).toISOString(),
        completedAt: file.completedAt === null ? null : new Date(file.completedAt).toISOString(),
      })),
    };
  }

  getBatch(batchId: string): BatchRecord | undefined {
    return this.repository.getBatch(batchId);
  }

  listFiles(batchId: string): FileRecord[] {
    return this.repository.listFiles(batchId);
  }

  getFileWithBatch(fileId: string): FileWithBatch | undefined {
    return this.repository.getFileWithBatch(fileId);
  }

  private enqueue(fileId: string, timeoutMs: number): void {
    void this.queue
      .run(() => this.processFile(fileId), timeoutMs)
      .catch((error: unknown) => {
        this.logger.error({ err: error, fileId }, 'batch conversion task failed');
      });
  }

  private async processFile(fileId: string): Promise<void> {
    const now = Date.now();
    const file = this.repository.claimFile(fileId, now);
    if (!file) return;

    try {
      if (!file.inputStorageKey) {
        throw new AppError('INPUT_MISSING', 'The uploaded input file is missing', 422);
      }

      const input = await this.storage.read(file.inputStorageKey);
      const options = JSON.parse(file.optionsJson) as ConvertOptions;
      const timeoutSeconds = options.removeBackground
        ? Math.max(this.config.limits.conversionTimeoutSeconds, this.config.bgTimeoutSeconds + 10)
        : this.config.limits.conversionTimeoutSeconds;
      const result = await convertImage(input, options, {
        maxPixels: this.config.limits.maxPixels,
        timeoutSeconds,
        backgroundRemover: this.backgroundRemover,
        backgroundTimeoutSeconds: this.config.bgTimeoutSeconds,
        defaultBackgroundModel: this.config.bgDefaultModel,
      });

      const outputStorageKey = `results/${file.batchId}/${file.id}.${result.outputFormat.extension}`;
      if (this.repository.getBatch(file.batchId)?.status === 'expired') {
        return;
      }
      await this.storage.write(outputStorageKey, result.data);

      const completion: FileCompletion = {
        outputFormat: result.outputFormat.id,
        outputBytes: result.outputBytes,
        outputWidth: result.width,
        outputHeight: result.height,
        outputStorageKey,
      };
      this.repository.markFileCompleted(file.id, completion, Date.now());

      const context = this.analytics?.getBatchContext(file.batchId);
      this.analytics?.recordConversion(context, {
        inputFormat: result.inputFormat.id,
        outputFormat: result.outputFormat.id,
        inputBytes: result.inputBytes,
        outputBytes: result.outputBytes,
        width: result.width,
        height: result.height,
        durationMs: result.durationMs,
        source: 'batch',
        ...(options.removeBackground
          ? { backgroundModel: options.backgroundModel ?? this.config.bgDefaultModel }
          : {}),
      });
    } catch (error) {
      const failed = isAppError(error)
        ? error
        : new AppError('CONVERSION_FAILED', 'Image conversion failed', 500);
      this.logger.error({ err: error, fileId }, 'batch file conversion failed');
      this.repository.markFileFailed(file.id, failed.code, failed.message, Date.now());
      const context = this.analytics?.getBatchContext(file.batchId);
      this.analytics?.recordError(context, {
        code: failed.code,
        statusCode: failed.statusCode,
        path: '/batch',
        source: 'batch',
      });
    } finally {
      try {
        this.refreshBatch(file.batchId);
      } catch (error) {
        this.logger.error({ err: error, batchId: file.batchId }, 'failed to refresh batch');
      }
    }
  }

  private finalizeBatch(batchId: string, now: number): void {
    const counts = this.repository.countFiles(batchId);
    if (counts.queued + counts.processing > 0) {
      this.repository.updateBatchProgress(batchId, statusFor(counts), counts, now);
      return;
    }

    const lastCompletedAt = this.repository.getLastCompletedAt(batchId) ?? now;
    this.repository.finalizeBatch(
      batchId,
      statusFor(counts),
      counts,
      lastCompletedAt,
      lastCompletedAt + this.retentionMs,
      now,
    );
  }

  private refreshBatch(batchId: string): void {
    const batch = this.repository.getBatch(batchId);
    if (!batch || batch.status === 'expired') return;
    this.finalizeBatch(batchId, Date.now());
  }
}
