import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BatchRepository } from '../src/db/batch-repository.js';
import { openDatabase, type Db } from '../src/db/database.js';
import type { BatchRecord, FileRecord } from '../src/db/types.js';
import { RetentionService } from '../src/jobs/retention-service.js';
import { LocalDiskDriver } from '../src/storage/local-disk.js';

const logger = {
  info: () => undefined,
  error: () => undefined,
};

interface Fixture {
  db: Db;
  repository: BatchRepository;
  storage: LocalDiskDriver;
  retention: RetentionService;
  dataDir: string;
}

async function createFixture(): Promise<Fixture> {
  const dataDir = mkdtempSync(join(tmpdir(), 'openpic-retention-'));
  const db = openDatabase(':memory:');
  const repository = new BatchRepository(db);
  const storage = new LocalDiskDriver(dataDir);
  await storage.ensure();
  const retention = new RetentionService(repository, storage, 10, logger);
  return { db, repository, storage, retention, dataDir };
}

async function insertCompletedBatch(
  fixture: Fixture,
  batchId: string,
  expiresAt: number,
): Promise<{ inputKey: string; outputKey: string }> {
  const now = Date.now();
  const fileId = `${batchId.slice(0, 31)}e`;
  const inputKey = `uploads/${batchId}/${fileId}`;
  const outputKey = `results/${batchId}/${fileId}.webp`;
  await fixture.storage.write(inputKey, Buffer.from('input'));
  await fixture.storage.write(outputKey, Buffer.from('output'));

  const batch: BatchRecord = {
    id: batchId,
    status: 'completed',
    createdAt: now - 10_000,
    updatedAt: now - 1_000,
    lastCompletedAt: now - 1_000,
    expiresAt,
    totalFiles: 1,
    completedFiles: 1,
    failedFiles: 0,
  };
  const file: FileRecord = {
    id: fileId,
    batchId,
    position: 0,
    name: 'test.png',
    status: 'completed',
    inputFormat: 'png',
    outputFormat: 'webp',
    inputBytes: 5,
    outputBytes: 6,
    outputWidth: 4,
    outputHeight: 4,
    optionsJson: '{}',
    inputStorageKey: inputKey,
    outputStorageKey: outputKey,
    errorCode: null,
    errorMessage: null,
    createdAt: now - 10_000,
    updatedAt: now - 1_000,
    completedAt: now - 1_000,
  };
  fixture.repository.createBatch(batch, [file]);
  return { inputKey, outputKey };
}

describe('retention cleanup', () => {
  let fixture: Fixture;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'));
    fixture = await createFixture();
  });

  afterEach(() => {
    fixture.db.close();
    rmSync(fixture.dataDir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it('deletes expired files and marks the batch and files expired', async () => {
    const batchId = 'a'.repeat(32);
    const now = Date.now();
    const { inputKey, outputKey } = await insertCompletedBatch(fixture, batchId, now - 1_000);

    const cleaned = await fixture.retention.cleanupExpired(now);
    expect(cleaned).toBe(1);

    expect(fixture.repository.getBatch(batchId)?.status).toBe('expired');
    const files = fixture.repository.listFiles(batchId);
    expect(files[0]?.status).toBe('expired');
    expect(files[0]?.inputStorageKey).toBeNull();
    expect(files[0]?.outputStorageKey).toBeNull();
    await expect(fixture.storage.stat(inputKey)).resolves.toBeNull();
    await expect(fixture.storage.stat(outputKey)).resolves.toBeNull();
  });

  it('leaves a batch that has not reached its expiry alone', async () => {
    const batchId = 'b'.repeat(32);
    const now = Date.now();
    const { inputKey, outputKey } = await insertCompletedBatch(
      fixture,
      batchId,
      now + 60 * 60 * 1000,
    );

    const cleaned = await fixture.retention.cleanupExpired(now);
    expect(cleaned).toBe(0);
    expect(fixture.repository.getBatch(batchId)?.status).toBe('completed');
    await expect(fixture.storage.stat(inputKey)).resolves.toEqual({ size: 5 });
    await expect(fixture.storage.stat(outputKey)).resolves.toEqual({ size: 6 });
  });

  it('is idempotent', async () => {
    const batchId = 'c'.repeat(32);
    const now = Date.now();
    await insertCompletedBatch(fixture, batchId, now - 1_000);

    expect(await fixture.retention.cleanupExpired(now)).toBe(1);
    expect(await fixture.retention.cleanupExpired(now)).toBe(0);
    expect(fixture.repository.getBatch(batchId)?.status).toBe('expired');
  });

  it('recalculates expiry and cleans up batches when retention hours shrink', async () => {
    const batchId = 'd'.repeat(32);
    const now = Date.now();
    const { inputKey, outputKey } = await insertCompletedBatch(
      fixture,
      batchId,
      now + 24 * 60 * 60 * 1000,
    );

    // Move time forward 10 hours: still valid under 24h, expired under 8h.
    const later = now + 10 * 60 * 60 * 1000;
    expect(await fixture.retention.cleanupExpired(later)).toBe(0);

    const cleaned = await fixture.retention.updateRetentionHours(8, later);
    expect(cleaned).toBe(1);
    expect(fixture.repository.getBatch(batchId)?.status).toBe('expired');
    await expect(fixture.storage.stat(inputKey)).resolves.toBeNull();
    await expect(fixture.storage.stat(outputKey)).resolves.toBeNull();
  });

  it('purges all active batches and stored files immediately', async () => {
    const first = 'e'.repeat(32);
    const second = 'f'.repeat(32);
    const now = Date.now();
    const firstKeys = await insertCompletedBatch(fixture, first, now + 24 * 60 * 60 * 1000);
    const secondKeys = await insertCompletedBatch(fixture, second, now + 48 * 60 * 60 * 1000);

    const result = await fixture.retention.purgeAll(now);
    expect(result).toEqual({ purgedBatches: 2, purgedFiles: 2, freedBytes: 22 });

    expect(fixture.repository.getBatch(first)?.status).toBe('expired');
    expect(fixture.repository.getBatch(second)?.status).toBe('expired');
    await expect(fixture.storage.stat(firstKeys.inputKey)).resolves.toBeNull();
    await expect(fixture.storage.stat(firstKeys.outputKey)).resolves.toBeNull();
    await expect(fixture.storage.stat(secondKeys.inputKey)).resolves.toBeNull();
    await expect(fixture.storage.stat(secondKeys.outputKey)).resolves.toBeNull();
  });
});
