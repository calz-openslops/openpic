import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  it('applies documented defaults', () => {
    const config = parseEnv({});
    expect(config.nodeEnv).toBe('development');
    expect(config.port).toBe(3000);
    expect(config.retentionHours).toBe(24);
    expect(config.cleanupIntervalMinutes).toBe(10);
    expect(config.enablePdfInput).toBe(false);
    expect(config.bgDefaultModel).toBe('birefnet-general-lite');
    expect(config.bgConcurrency).toBe(1);
    expect(config.limits.maxFileSizeBytes).toBe(50 * 1024 * 1024);
    expect(config.limits.maxPixels).toBe(100_000_000);
    expect(config.limits.maxFilesPerBatch).toBe(30);
    expect(config.limits.conversionTimeoutSeconds).toBe(60);
    expect(config.limits.conversionConcurrency).toBeGreaterThanOrEqual(1);
  });

  it('parses booleans and comma-separated CORS origins', () => {
    const config = parseEnv({
      TRUST_PROXY: 'true',
      CORS_ORIGINS: 'https://a.test, https://b.test',
    });
    expect(config.trustProxy).toBe(true);
    expect(config.corsOrigins).toEqual(['https://a.test', 'https://b.test']);
  });

  it('honours an explicit conversion concurrency', () => {
    const config = parseEnv({ CONVERSION_CONCURRENCY: '4' });
    expect(config.limits.conversionConcurrency).toBe(4);
  });

  it('rejects invalid ports', () => {
    expect(() => parseEnv({ PORT: '0' })).toThrow(/Invalid environment configuration/);
  });

  it('rejects an invalid background remover URL', () => {
    expect(() => parseEnv({ BG_REMOVER_URL: 'not-a-url' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects an empty admin password in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        ADMIN_PASSWORD: '',
        SESSION_SECRET: 'x'.repeat(32),
        HASH_SALT_SECRET: 'y'.repeat(32),
      }),
    ).toThrow(/ADMIN_PASSWORD/);
  });

  it('rejects example admin passwords in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        ADMIN_PASSWORD: 'change-me',
        SESSION_SECRET: 'x'.repeat(32),
        HASH_SALT_SECRET: 'y'.repeat(32),
      }),
    ).toThrow(/ADMIN_PASSWORD/);
  });

  it('rejects short secrets in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        ADMIN_PASSWORD: 'a-real-password',
        SESSION_SECRET: 'short',
        HASH_SALT_SECRET: 'y'.repeat(32),
      }),
    ).toThrow(/SESSION_SECRET/);
  });

  it('accepts a valid production configuration', () => {
    const config = parseEnv({
      NODE_ENV: 'production',
      ADMIN_PASSWORD: 'a-real-password',
      SESSION_SECRET: 'x'.repeat(32),
      HASH_SALT_SECRET: 'y'.repeat(32),
    });
    expect(config.isProduction).toBe(true);
  });
});
