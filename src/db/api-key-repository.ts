import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from './database.js';

export interface ApiKeyRecord {
  readonly id: string;
  readonly label: string;
  readonly keyPrefix: string;
  readonly createdAt: number;
  readonly lastUsedAt: number | null;
  readonly revokedAt: number | null;
  readonly requestCount: number;
}

export interface CreatedApiKey {
  readonly record: ApiKeyRecord;
  readonly secret: string;
}

interface ApiKeyRow {
  readonly id: string;
  readonly label: string;
  readonly key_prefix: string;
  readonly key_hash: string;
  readonly created_at: number;
  readonly last_used_at: number | null;
  readonly revoked_at: number | null;
  readonly request_count: number;
}

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function mapRow(row: ApiKeyRow): ApiKeyRecord {
  return {
    id: row.id,
    label: row.label,
    keyPrefix: row.key_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    requestCount: row.request_count,
  };
}

export class ApiKeyRepository {
  constructor(private readonly db: Db) {}

  create(label: string, now = Date.now()): CreatedApiKey {
    const id = randomBytes(8).toString('hex');
    const secret = `opk_${randomBytes(24).toString('base64url')}`;
    const keyPrefix = secret.slice(0, 12);
    const keyHash = hashSecret(secret);
    const trimmed = label.trim();

    this.db
      .prepare(
        `INSERT INTO api_keys (id, label, key_prefix, key_hash, created_at, request_count)
         VALUES (?, ?, ?, ?, ?, 0)`,
      )
      .run(id, trimmed, keyPrefix, keyHash, now);

    return {
      secret,
      record: {
        id,
        label: trimmed,
        keyPrefix,
        createdAt: now,
        lastUsedAt: null,
        revokedAt: null,
        requestCount: 0,
      },
    };
  }

  verify(secret: string): ApiKeyRecord | undefined {
    const trimmed = secret.trim();
    if (trimmed.length === 0) return undefined;

    const hash = hashSecret(trimmed);
    const row = this.db
      .prepare('SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL')
      .get(hash) as ApiKeyRow | undefined;
    if (!row) return undefined;

    const left = Buffer.from(row.key_hash, 'utf8');
    const right = Buffer.from(hash, 'utf8');
    if (left.length !== right.length || !timingSafeEqual(left, right)) return undefined;

    return mapRow(row);
  }

  recordUsage(id: string, now = Date.now()): void {
    this.db
      .prepare(
        'UPDATE api_keys SET request_count = request_count + 1, last_used_at = ? WHERE id = ?',
      )
      .run(now, id);
  }

  list(): ApiKeyRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM api_keys ORDER BY created_at DESC')
      .all() as ApiKeyRow[];
    return rows.map(mapRow);
  }

  revoke(id: string, now = Date.now()): boolean {
    const result = this.db
      .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(now, id);
    return result.changes === 1;
  }
}
