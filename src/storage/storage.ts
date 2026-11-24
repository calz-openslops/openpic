import type { Readable } from 'node:stream';

export interface StorageStat {
  readonly size: number;
}

export interface StorageDriver {
  ensure(): Promise<void>;
  write(key: string, data: Buffer): Promise<number>;
  writeStream(key: string, stream: Readable): Promise<number>;
  read(key: string): Promise<Buffer>;
  readHead(key: string, length: number): Promise<Buffer>;
  createReadStream(key: string): Readable;
  stat(key: string): Promise<StorageStat | null>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
}
