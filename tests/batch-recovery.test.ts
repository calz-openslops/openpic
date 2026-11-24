import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from '../src/config/env.js';
import { BatchRepository } from '../src/db/batch-repository.js';
import { openDatabase, type Db } from '../src/db/database.js';
import type { BatchRecord, FileRecord } from '../src/db/types.js';
import { BatchService } from '../src/jobs/batch-service.js';
import { ConversionQueue } from '../src/jobs/conversion-queue.js';
import { LocalDiskDriver } from '../src/storage/local-disk.js';
import { makePng } from './helpers/images.js';

const logger = {
  info: () => undefined,
  error: () => undefined,
};

describe('batch recovery', () => {
  let dataDir: string;
  let db: Db;
  let repository: BatchRepository;
  let storage: LocalDiskDriver;
  let queue: ConversionQueue;
  let service: BatchService;

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'openpic-recovery-'));
    db = openDatabase(':memory:');
    repository = new BatchRepository(db);
    storage = new LocalDiskDriver(dataDir);
    await storage.ensure();
    queue = new ConversionQueue(1);
    const config = parseEnv({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      RETENTION_HOURS: '24',
      CONVERSION_TIMEOUT_SECONDS: '5',
      MAX_PIXELS_MP: '10',
    });
    service = new BatchService(repository, storage, queue, config, logger);
  });

  afterEach(async () => {
    await queue.drain();
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('requeues and completes processing files after a restart', async () => {
    const batchId = 'd'.repeat(32);
    const fileId = 'e'.repeat(32);
    const inputKey = `uploads/${batchId}/${fileId}`;
    const outputKey = `results/${batchId}/${fileId}.webp`;
    const input = await makePng(32, 24);
    await storage.write(inputKey, input);
    const now = Date.now();

    const batch: BatchRecord = {
      id: batchId,
      status: 'processing',
      createdAt: now - 1_000,
      updatedAt: now - 1_000,
      lastCompletedAt: null,
      expiresAt: null,
      totalFiles: 1,
      completedFiles: 0,
      failedFiles: 0,
    };
    const file: FileRecord = {
      id: fileId,
      batchId,
      position: 0,
      name: 'interrupted.png',
      status: 'processing',
      inputFormat: 'png',
      outputFormat: 'webp',
      inputBytes: input.length,
      outputBytes: null,
      outputWidth: null,
      outputHeight: null,
      optionsJson: JSON.stringify({
        format: 'webp',
        quality: 82,
        lossless: false,
        fit: 'inside',
        withoutEnlargement: true,
        background: '#ffffff',
        autoOrient: true,
        keepMetadata: false,
      }),
      inputStorageKey: inputKey,
      outputStorageKey: outputKey,
      errorCode: null,
      errorMessage: null,
      createdAt: now - 1_000,
      updatedAt: now - 1_000,
      completedAt: null,
    };
    repository.createBatch(batch, [file]);

    await service.recover();

    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (repository.getFile(fileId)?.status === 'completed') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await queue.drain();

    expect(repository.getFile(fileId)?.status).toBe('completed');
    const completedBatch = repository.getBatch(batchId);
    expect(completedBatch?.status).toBe('completed');
    expect(completedBatch?.lastCompletedAt).not.toBeNull();
    expect(completedBatch?.expiresAt).not.toBeNull();
    await expect(storage.stat(outputKey)).resolves.not.toBeNull();
  });

  it('marks a queued file with a missing input as failed', async () => {
    const batchId = 'f'.repeat(32);
    const fileId = '1'.repeat(32);
    const now = Date.now();

    const batch: BatchRecord = {
      id: batchId,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      lastCompletedAt: null,
      expiresAt: null,
      totalFiles: 1,
      completedFiles: 0,
      failedFiles: 0,
    };
    const file: FileRecord = {
      id: fileId,
      batchId,
      position: 0,
      name: 'missing.png',
      status: 'queued',
      inputFormat: 'png',
      outputFormat: 'webp',
      inputBytes: 10,
      outputBytes: null,
      outputWidth: null,
      outputHeight: null,
      optionsJson: JSON.stringify({
        format: 'webp',
        quality: 82,
        lossless: false,
        fit: 'inside',
        withoutEnlargement: true,
        background: '#ffffff',
        autoOrient: true,
        keepMetadata: false,
      }),
      inputStorageKey: `uploads/${batchId}/${fileId}`,
      outputStorageKey: `results/${batchId}/${fileId}.webp`,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    repository.createBatch(batch, [file]);

    await service.recover();

    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (repository.getFile(fileId)?.status === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await queue.drain();

    const failed = repository.getFile(fileId);
    expect(failed?.status).toBe('failed');
    expect(failed?.errorCode).toBe('CONVERSION_FAILED');
    expect(repository.getBatch(batchId)?.status).toBe('failed');
    expect(repository.getBatch(batchId)?.expiresAt).not.toBeNull();
  });
});
