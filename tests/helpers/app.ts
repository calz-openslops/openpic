import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { parseEnv, type AppConfig } from '../../src/config/env.js';

export interface TestApp {
  readonly app: FastifyInstance;
  readonly config: AppConfig;
  readonly dataDir: string;
  readonly close: () => Promise<void>;
}

export async function createTestApp(env: Readonly<Record<string, string>> = {}): Promise<TestApp> {
  const dataDir = mkdtempSync(join(tmpdir(), 'openpic-test-'));
  const config = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    ...env,
  });
  const app = await buildApp(config);

  return {
    app,
    config,
    dataDir,
    close: async () => {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
