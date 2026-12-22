import type { Db } from './database.js';
import type { BatchCounts, BatchRecord, BatchStatus, FileRecord, FileWithBatch } from './types.js';

interface BatchRow {
  readonly id: string;
  readonly status: BatchStatus;
  readonly created_at: number;
  readonly updated_at: number;
  readonly last_completed_at: number | null;
  readonly expires_at: number | null;
  readonly total_files: number;
  readonly completed_files: number;
  readonly failed_files: number;
}

interface FileRow {
  readonly id: string;
  readonly batch_id: string;
  readonly position: number;
  readonly name: string;
  readonly status: FileRecord['status'];
  readonly input_format: string | null;
  readonly output_format: string | null;
  readonly input_bytes: number;
  readonly output_bytes: number | null;
  readonly output_width: number | null;
  readonly output_height: number | null;
  readonly options_json: string;
  readonly input_storage_key: string | null;
  readonly output_storage_key: string | null;
  readonly error_code: string | null;
  readonly error_message: string | null;
  readonly created_at: number;
  readonly updated_at: number;
  readonly completed_at: number | null;
}

interface CountRow {
  readonly total: number;
  readonly queued: number;
  readonly processing: number;
  readonly completed: number;
  readonly failed: number;
  readonly expired: number;
}

function mapBatch(row: BatchRow): BatchRecord {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastCompletedAt: row.last_completed_at,
    expiresAt: row.expires_at,
    totalFiles: row.total_files,
    completedFiles: row.completed_files,
    failedFiles: row.failed_files,
  };
}

function mapFile(row: FileRow): FileRecord {
  return {
    id: row.id,
    batchId: row.batch_id,
    position: row.position,
    name: row.name,
    status: row.status,
    inputFormat: row.input_format,
    outputFormat: row.output_format,
    inputBytes: row.input_bytes,
    outputBytes: row.output_bytes,
    outputWidth: row.output_width,
    outputHeight: row.output_height,
    optionsJson: row.options_json,
    inputStorageKey: row.input_storage_key,
    outputStorageKey: row.output_storage_key,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export interface FileCompletion {
  readonly outputFormat: string;
  readonly outputBytes: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly outputStorageKey: string;
}

export class BatchRepository {
  constructor(private readonly db: Db) {}

  createBatch(batch: BatchRecord, files: readonly FileRecord[]): void {
    const insertBatch = this.db.prepare(`
      INSERT INTO batches (
        id, status, created_at, updated_at, last_completed_at, expires_at,
        total_files, completed_files, failed_files
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertFile = this.db.prepare(`
      INSERT INTO files (
        id, batch_id, position, name, status, input_format, output_format,
        input_bytes, output_bytes, output_width, output_height, options_json,
        input_storage_key, output_storage_key, error_code, error_message,
        created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insert = this.db.transaction(() => {
      insertBatch.run(
        batch.id,
        batch.status,
        batch.createdAt,
        batch.updatedAt,
        batch.lastCompletedAt,
        batch.expiresAt,
        batch.totalFiles,
        batch.completedFiles,
        batch.failedFiles,
      );

      for (const file of files) {
        insertFile.run(
          file.id,
          file.batchId,
          file.position,
          file.name,
          file.status,
          file.inputFormat,
          file.outputFormat,
          file.inputBytes,
          file.outputBytes,
          file.outputWidth,
          file.outputHeight,
          file.optionsJson,
          file.inputStorageKey,
          file.outputStorageKey,
          file.errorCode,
          file.errorMessage,
          file.createdAt,
          file.updatedAt,
          file.completedAt,
        );
      }
    });

    insert();
  }

  getBatch(id: string): BatchRecord | undefined {
    const row = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(id) as
      BatchRow | undefined;
    return row ? mapBatch(row) : undefined;
  }

  listFiles(batchId: string): FileRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM files WHERE batch_id = ? ORDER BY position ASC')
      .all(batchId) as FileRow[];
    return rows.map(mapFile);
  }

  getFile(id: string): FileRecord | undefined {
    const row = this.db.prepare('SELECT * FROM files WHERE id = ?').get(id) as FileRow | undefined;
    return row ? mapFile(row) : undefined;
  }

  getFileWithBatch(id: string): FileWithBatch | undefined {
    const file = this.getFile(id);
    if (!file) return undefined;
    const batch = this.getBatch(file.batchId);
    return batch ? { file, batch } : undefined;
  }

  claimFile(id: string, now: number): FileRecord | undefined {
    const result = this.db
      .prepare(
        "UPDATE files SET status = 'processing', updated_at = ? WHERE id = ? AND status = 'queued'",
      )
      .run(now, id);
    return result.changes === 1 ? this.getFile(id) : undefined;
  }

  markFileCompleted(id: string, completion: FileCompletion, now: number): void {
    this.db
      .prepare(
        `UPDATE files SET
          status = 'completed',
          output_format = ?,
          output_bytes = ?,
          output_width = ?,
          output_height = ?,
          output_storage_key = ?,
          error_code = NULL,
          error_message = NULL,
          updated_at = ?,
          completed_at = ?
        WHERE id = ?`,
      )
      .run(
        completion.outputFormat,
        completion.outputBytes,
        completion.outputWidth,
        completion.outputHeight,
        completion.outputStorageKey,
        now,
        now,
        id,
      );
  }

  markFileFailed(id: string, code: string, message: string, now: number): void {
    this.db
      .prepare(
        `UPDATE files SET
          status = 'failed',
          error_code = ?,
          error_message = ?,
          output_storage_key = NULL,
          output_bytes = NULL,
          output_width = NULL,
          output_height = NULL,
          updated_at = ?,
          completed_at = ?
        WHERE id = ?`,
      )
      .run(code, message, now, now, id);
  }

  countFiles(batchId: string): BatchCounts {
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END), 0) AS queued,
          COALESCE(SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END), 0) AS processing,
          COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
          COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
          COALESCE(SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END), 0) AS expired
        FROM files WHERE batch_id = ?`,
      )
      .get(batchId) as CountRow;

    return {
      total: row.total,
      queued: row.queued,
      processing: row.processing,
      completed: row.completed,
      failed: row.failed,
      expired: row.expired,
    };
  }

  updateBatchProgress(
    batchId: string,
    status: BatchStatus,
    counts: BatchCounts,
    now: number,
  ): void {
    this.db
      .prepare(
        `UPDATE batches SET
          status = ?,
          completed_files = ?,
          failed_files = ?,
          updated_at = ?
        WHERE id = ? AND status <> 'expired'`,
      )
      .run(status, counts.completed, counts.failed, now, batchId);
  }

  finalizeBatch(
    batchId: string,
    status: BatchStatus,
    counts: BatchCounts,
    lastCompletedAt: number,
    expiresAt: number,
    now: number,
  ): void {
    this.db
      .prepare(
        `UPDATE batches SET
          status = ?,
          completed_files = ?,
          failed_files = ?,
          last_completed_at = COALESCE(last_completed_at, ?),
          expires_at = COALESCE(expires_at, ?),
          updated_at = ?
        WHERE id = ? AND status <> 'expired'`,
      )
      .run(status, counts.completed, counts.failed, lastCompletedAt, expiresAt, now, batchId);
  }

  getLastCompletedAt(batchId: string): number | null {
    const row = this.db
      .prepare('SELECT MAX(completed_at) AS last_completed_at FROM files WHERE batch_id = ?')
      .get(batchId) as { last_completed_at: number | null };
    return row.last_completed_at;
  }

  resetProcessing(now: number): number {
    const result = this.db
      .prepare(
        `UPDATE files SET status = 'queued', updated_at = ?
         WHERE status = 'processing'
           AND batch_id IN (SELECT id FROM batches WHERE status <> 'expired')`,
      )
      .run(now);
    return result.changes;
  }

  listQueuedFiles(): FileRecord[] {
    const rows = this.db
      .prepare(
        `SELECT f.* FROM files f
         JOIN batches b ON b.id = f.batch_id
         WHERE f.status = 'queued' AND b.status <> 'expired'
         ORDER BY b.created_at ASC, f.position ASC`,
      )
      .all() as FileRow[];
    return rows.map(mapFile);
  }

  listBatchesNeedingFinalize(): BatchRecord[] {
    const rows = this.db
      .prepare(
        `SELECT b.* FROM batches b
         WHERE b.status <> 'expired'
           AND b.last_completed_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM files f
             WHERE f.batch_id = b.id AND f.status IN ('queued', 'processing')
           )`,
      )
      .all() as BatchRow[];
    return rows.map(mapBatch);
  }

  listExpiredBatches(now: number): BatchRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM batches
         WHERE expires_at IS NOT NULL AND expires_at <= ? AND status <> 'expired'
         ORDER BY expires_at ASC`,
      )
      .all(now) as BatchRow[];
    return rows.map(mapBatch);
  }

  listActiveBatches(): BatchRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM batches WHERE status <> 'expired' ORDER BY created_at ASC")
      .all() as BatchRow[];
    return rows.map(mapBatch);
  }

  updateRetentionWindow(retentionMs: number, now = Date.now()): number {
    const result = this.db
      .prepare(
        `UPDATE batches
         SET expires_at = last_completed_at + ?, updated_at = ?
         WHERE status <> 'expired' AND last_completed_at IS NOT NULL`,
      )
      .run(retentionMs, now);
    return result.changes;
  }

  markBatchExpired(batchId: string, now: number): void {
    const expire = this.db.transaction(() => {
      this.db
        .prepare("UPDATE batches SET status = 'expired', updated_at = ? WHERE id = ?")
        .run(now, batchId);
      this.db
        .prepare(
          `UPDATE files SET
            status = 'expired',
            input_storage_key = NULL,
            output_storage_key = NULL,
            updated_at = ?
          WHERE batch_id = ?`,
        )
        .run(now, batchId);
    });
    expire();
  }
}
