export type BatchStatus = 'queued' | 'processing' | 'completed' | 'partial' | 'failed' | 'expired';

export type FileStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'expired';

export interface BatchRecord {
  readonly id: string;
  readonly status: BatchStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastCompletedAt: number | null;
  readonly expiresAt: number | null;
  readonly totalFiles: number;
  readonly completedFiles: number;
  readonly failedFiles: number;
}

export interface FileRecord {
  readonly id: string;
  readonly batchId: string;
  readonly position: number;
  readonly name: string;
  readonly status: FileStatus;
  readonly inputFormat: string | null;
  readonly outputFormat: string | null;
  readonly inputBytes: number;
  readonly outputBytes: number | null;
  readonly outputWidth: number | null;
  readonly outputHeight: number | null;
  readonly optionsJson: string;
  readonly inputStorageKey: string | null;
  readonly outputStorageKey: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly completedAt: number | null;
}

export interface BatchCounts {
  readonly total: number;
  readonly queued: number;
  readonly processing: number;
  readonly completed: number;
  readonly failed: number;
  readonly expired: number;
}

export interface FileWithBatch {
  readonly file: FileRecord;
  readonly batch: BatchRecord;
}
