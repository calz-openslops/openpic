import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { StorageDriver, StorageStat } from './storage.js';

export class LocalDiskDriver implements StorageDriver {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async ensure(): Promise<void> {
    await Promise.all([
      mkdir(this.root, { recursive: true }),
      mkdir(resolve(this.root, 'uploads'), { recursive: true }),
      mkdir(resolve(this.root, 'results'), { recursive: true }),
      mkdir(resolve(this.root, 'tmp'), { recursive: true }),
    ]);
  }

  async write(key: string, data: Buffer): Promise<number> {
    const path = this.resolveKey(key);
    const directory = dirname(path);
    await mkdir(directory, { recursive: true });

    const temporary = `${path}.tmp-${randomBytes(6).toString('hex')}`;
    try {
      await writeFile(temporary, data, { flag: 'wx' });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }

    return data.length;
  }

  async writeStream(key: string, stream: Readable): Promise<number> {
    const path = this.resolveKey(key);
    const directory = dirname(path);
    await mkdir(directory, { recursive: true });

    const temporary = `${path}.tmp-${randomBytes(6).toString('hex')}`;
    try {
      await pipeline(stream, createWriteStream(temporary, { flags: 'wx' }));
      const info = await stat(temporary);
      await rename(temporary, path);
      return info.size;
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async read(key: string): Promise<Buffer> {
    return readFile(this.resolveKey(key));
  }

  async readHead(key: string, length: number): Promise<Buffer> {
    const handle = await open(this.resolveKey(key), 'r');
    try {
      const buffer = Buffer.alloc(Math.max(0, length));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  createReadStream(key: string): Readable {
    return createReadStream(this.resolveKey(key));
  }

  async stat(key: string): Promise<StorageStat | null> {
    try {
      const info = await stat(this.resolveKey(key));
      return info.isFile() ? { size: info.size } : null;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolveKey(key), { force: true });
  }

  async removePrefix(prefix: string): Promise<void> {
    await rm(this.resolveKey(prefix), { force: true, recursive: true });
  }

  private resolveKey(key: string): string {
    const normalized = key.replace(/\\/g, '/');
    const parts = normalized.split('/');
    if (
      normalized.length === 0 ||
      normalized.startsWith('/') ||
      normalized.includes('\0') ||
      parts.some((part) => part.length === 0 || part === '.' || part === '..')
    ) {
      throw new Error(`Invalid storage key: ${key}`);
    }

    const path = resolve(this.root, normalized);
    if (path !== this.root && !path.startsWith(`${this.root}${sep}`)) {
      throw new Error(`Storage key escapes the data directory: ${key}`);
    }
    return path;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
