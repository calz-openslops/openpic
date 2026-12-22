import { availableParallelism } from 'node:os';
import { z } from 'zod';
import { BACKGROUND_MODELS } from '../core/background.js';

const booleanEnv = z.preprocess((value) => {
  if (value === undefined || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  return value;
}, z.boolean().default(false));

const optionalPositiveInt = z.preprocess(
  (value) => (value === undefined || value === '' ? undefined : value),
  z.coerce.number().int().min(1).optional(),
);

const optionalString = z.preprocess(
  (value) => (value === undefined || value === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().default('0.0.0'),

  DATA_DIR: z.string().default('./data'),
  DATABASE_PATH: optionalString,

  TRUST_PROXY: booleanEnv,
  CORS_ORIGINS: z.string().default(''),

  ADMIN_USER: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().default(''),
  SESSION_SECRET: z.string().default(''),
  HASH_SALT_SECRET: z.string().default(''),

  RETENTION_HOURS: z.coerce.number().int().min(1).default(24),
  CLEANUP_INTERVAL_MINUTES: z.coerce.number().int().min(1).default(10),
  ANALYTICS_RETENTION_DAYS: z.coerce.number().int().min(1).default(365),

  ENABLE_PDF_INPUT: booleanEnv,
  BG_REMOVER_URL: z.url().default('http://bg-remover:7000'),
  BG_DEFAULT_MODEL: z.enum(BACKGROUND_MODELS).default('birefnet-general-lite'),
  BG_CONCURRENCY: z.coerce.number().int().min(1).default(1),
  BG_TIMEOUT_SECONDS: z.coerce.number().int().min(1).default(180),

  MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).default(50),
  MAX_PIXELS_MP: z.coerce.number().int().min(1).default(100),
  MAX_FILES_PER_BATCH: z.coerce.number().int().min(1).default(30),
  CONVERSION_TIMEOUT_SECONDS: z.coerce.number().int().min(1).default(60),
  CONVERSION_CONCURRENCY: optionalPositiveInt,

  GEOIP_DB_PATH: optionalString,
  ALLOW_PRIVATE_WEBHOOKS: booleanEnv,
  TURNSTILE_SITE_KEY: optionalString,
  TURNSTILE_SECRET_KEY: optionalString,
});

export type LogLevel = z.infer<typeof envSchema>['LOG_LEVEL'];
export type BackgroundModel = z.infer<typeof envSchema>['BG_DEFAULT_MODEL'];

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly isProduction: boolean;
  readonly host: string;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly appVersion: string;
  readonly dataDir: string;
  readonly databasePath: string;
  readonly trustProxy: boolean;
  readonly corsOrigins: readonly string[];
  readonly admin: {
    readonly user: string;
    readonly password: string;
    readonly sessionSecret: string;
  };
  readonly hashSaltSecret: string;
  readonly retentionHours: number;
  readonly cleanupIntervalMinutes: number;
  readonly analyticsRetentionDays: number;
  readonly enablePdfInput: boolean;
  readonly bgRemoverUrl: string;
  readonly bgDefaultModel: BackgroundModel;
  readonly bgConcurrency: number;
  readonly bgTimeoutSeconds: number;
  readonly limits: {
    readonly maxFileSizeBytes: number;
    readonly maxPixels: number;
    readonly maxFilesPerBatch: number;
    readonly conversionTimeoutSeconds: number;
    readonly conversionConcurrency: number;
  };
  readonly allowPrivateWebhooks: boolean;
  readonly geoipDbPath: string | undefined;
  readonly turnstile: {
    readonly siteKey: string | undefined;
    readonly secretKey: string | undefined;
  };
}

const EXAMPLE_PASSWORDS = new Set(['', 'change-me', 'changeme', 'password', 'example', 'admin']);

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';

  if (isProduction) {
    if (EXAMPLE_PASSWORDS.has(env.ADMIN_PASSWORD.trim().toLowerCase())) {
      throw new Error('ADMIN_PASSWORD must be set to a non-example value in production');
    }
    if (env.SESSION_SECRET.length < 32) {
      throw new Error('SESSION_SECRET must be at least 32 characters in production');
    }
    if (env.HASH_SALT_SECRET.length < 32) {
      throw new Error('HASH_SALT_SECRET must be at least 32 characters in production');
    }
  }

  const conversionConcurrency =
    env.CONVERSION_CONCURRENCY ?? Math.max(1, Math.floor(availableParallelism() / 2));

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    appVersion: env.APP_VERSION,
    dataDir: env.DATA_DIR,
    databasePath: env.DATABASE_PATH ?? `${env.DATA_DIR}/openpic.sqlite`,
    trustProxy: env.TRUST_PROXY,
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
    admin: {
      user: env.ADMIN_USER,
      password: env.ADMIN_PASSWORD,
      sessionSecret: env.SESSION_SECRET,
    },
    hashSaltSecret: env.HASH_SALT_SECRET,
    retentionHours: env.RETENTION_HOURS,
    cleanupIntervalMinutes: env.CLEANUP_INTERVAL_MINUTES,
    analyticsRetentionDays: env.ANALYTICS_RETENTION_DAYS,
    enablePdfInput: env.ENABLE_PDF_INPUT,
    bgRemoverUrl: env.BG_REMOVER_URL,
    bgDefaultModel: env.BG_DEFAULT_MODEL,
    bgConcurrency: env.BG_CONCURRENCY,
    bgTimeoutSeconds: env.BG_TIMEOUT_SECONDS,
    limits: {
      maxFileSizeBytes: env.MAX_FILE_SIZE_MB * 1024 * 1024,
      maxPixels: env.MAX_PIXELS_MP * 1_000_000,
      maxFilesPerBatch: env.MAX_FILES_PER_BATCH,
      conversionTimeoutSeconds: env.CONVERSION_TIMEOUT_SECONDS,
      conversionConcurrency,
    },
    allowPrivateWebhooks: env.ALLOW_PRIVATE_WEBHOOKS,
    geoipDbPath: env.GEOIP_DB_PATH,
    turnstile: {
      siteKey: env.TURNSTILE_SITE_KEY,
      secretKey: env.TURNSTILE_SECRET_KEY,
    },
  };
}

let cached: AppConfig | undefined;

export function loadConfig(raw: NodeJS.ProcessEnv = process.env): AppConfig {
  if (raw === process.env) {
    cached ??= parseEnv(raw);
    return cached;
  }
  return parseEnv(raw);
}
