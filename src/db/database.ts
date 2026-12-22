import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

interface Migration {
  readonly version: number;
  readonly sql: string;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE batches (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_completed_at INTEGER,
        expires_at INTEGER,
        total_files INTEGER NOT NULL,
        completed_files INTEGER NOT NULL DEFAULT 0,
        failed_files INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX idx_batches_expires_at ON batches (expires_at);

      CREATE TABLE files (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        input_format TEXT,
        output_format TEXT,
        input_bytes INTEGER NOT NULL,
        output_bytes INTEGER,
        output_width INTEGER,
        output_height INTEGER,
        options_json TEXT NOT NULL,
        input_storage_key TEXT,
        output_storage_key TEXT,
        error_code TEXT,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
      );

      CREATE INDEX idx_files_batch_id ON files (batch_id, position);
      CREATE INDEX idx_files_status ON files (status);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE analytics_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        visitor_hash TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT 'Unknown',
        referrer TEXT,
        browser TEXT NOT NULL,
        os TEXT NOT NULL,
        device TEXT NOT NULL,
        path TEXT,
        input_format TEXT,
        output_format TEXT,
        input_bytes INTEGER,
        output_bytes INTEGER,
        output_width INTEGER,
        output_height INTEGER,
        duration_ms INTEGER,
        background_model TEXT,
        error_code TEXT,
        source TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX idx_analytics_created_at ON analytics_events (created_at);
      CREATE INDEX idx_analytics_type_created_at ON analytics_events (type, created_at);
      CREATE INDEX idx_analytics_visitor ON analytics_events (visitor_hash);
      CREATE INDEX idx_analytics_country ON analytics_events (country);

      CREATE TABLE batch_analytics_contexts (
        batch_id TEXT PRIMARY KEY REFERENCES batches(id) ON DELETE CASCADE,
        visitor_hash TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT 'Unknown',
        referrer TEXT,
        browser TEXT NOT NULL,
        os TEXT NOT NULL,
        device TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
  {
    version: 4,
    sql: `
      CREATE TABLE api_keys (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER,
        request_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX idx_api_keys_hash ON api_keys (key_hash);

      ALTER TABLE analytics_events ADD COLUMN api_key_id TEXT;
      CREATE INDEX idx_analytics_api_key ON analytics_events (api_key_id, created_at);
      ALTER TABLE batch_analytics_contexts ADD COLUMN api_key_id TEXT;
    `,
  },
];

export function openDatabase(path: string): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }

  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');

  runMigrations(db);
  return db;
}

function runMigrations(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (row) => row.version,
    ),
  );

  const apply = db.transaction((migration: Migration) => {
    db.exec(migration.sql);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      migration.version,
      Date.now(),
    );
  });

  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.version)) apply(migration);
  }
}
