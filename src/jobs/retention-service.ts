import cron, { type ScheduledTask } from 'node-cron';
import type { AnalyticsRepository } from '../analytics/analytics-repository.js';
import type { BatchRepository } from '../db/batch-repository.js';
import type { StorageDriver } from '../storage/storage.js';
import type { JobLogger } from './logger.js';

export class RetentionService {
  private task: ScheduledTask | undefined;

  constructor(
    private readonly repository: BatchRepository,
    private readonly storage: StorageDriver,
    private readonly cleanupIntervalMinutes: number,
    private readonly logger: JobLogger,
    private readonly analytics?: AnalyticsRepository,
    private readonly analyticsRetentionDays = 365,
  ) {}

  async cleanupExpired(now = Date.now()): Promise<number> {
    const batches = this.repository.listExpiredBatches(now);
    let cleaned = 0;

    for (const batch of batches) {
      try {
        await this.storage.removePrefix(`uploads/${batch.id}`);
        await this.storage.removePrefix(`results/${batch.id}`);
        this.repository.markBatchExpired(batch.id, now);
        cleaned += 1;
      } catch (error) {
        this.logger.error({ err: error, batchId: batch.id }, 'failed to clean up expired batch');
      }
    }

    if (cleaned > 0) {
      this.logger.info({ batches: cleaned }, 'expired batches cleaned up');
    }

    if (this.analytics) {
      const removed = this.analytics.deleteOlderThan(
        now - this.analyticsRetentionDays * 24 * 60 * 60 * 1000,
      );
      if (removed > 0) {
        this.logger.info({ events: removed }, 'old analytics events cleaned up');
      }
    }

    return cleaned;
  }

  start(): void {
    if (this.task) return;
    const minutes = Math.min(59, Math.max(1, this.cleanupIntervalMinutes));
    this.task = cron.schedule(`*/${minutes} * * * *`, () => {
      void this.cleanupExpired().catch((error: unknown) => {
        this.logger.error({ err: error }, 'retention cleanup failed');
      });
    });
  }

  stop(): void {
    this.task?.stop();
    this.task = undefined;
  }
}
