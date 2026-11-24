import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalDiskDriver } from '../src/storage/local-disk.js';

describe('LocalDiskDriver', () => {
  let dataDir: string;
  let storage: LocalDiskDriver;

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'openpic-storage-'));
    storage = new LocalDiskDriver(dataDir);
    await storage.ensure();
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('writes, reads, heads, stats and removes objects', async () => {
    const data = Buffer.from('hello openpic');
    await expect(storage.write('uploads/a/b', data)).resolves.toBe(data.length);
    await expect(storage.read('uploads/a/b')).resolves.toEqual(data);
    await expect(storage.readHead('uploads/a/b', 5)).resolves.toEqual(Buffer.from('hello'));
    await expect(storage.stat('uploads/a/b')).resolves.toEqual({ size: data.length });
    await storage.remove('uploads/a/b');
    await expect(storage.stat('uploads/a/b')).resolves.toBeNull();
  });

  it('removes a prefix recursively', async () => {
    await storage.write('uploads/batch/one', Buffer.from('1'));
    await storage.write('uploads/batch/two', Buffer.from('2'));

    await storage.removePrefix('uploads/batch');
    await expect(storage.stat('uploads/batch/one')).resolves.toBeNull();
    await expect(storage.stat('uploads/batch/two')).resolves.toBeNull();
  });

  it('rejects keys that escape the data directory', async () => {
    await expect(storage.write('../escape', Buffer.from('x'))).rejects.toThrow(
      /Invalid storage key/,
    );
    await expect(storage.write('/absolute', Buffer.from('x'))).rejects.toThrow(
      /Invalid storage key/,
    );
  });
});
