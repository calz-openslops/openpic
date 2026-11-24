import { describe, expect, it } from 'vitest';
import { AppError } from '../src/core/errors.js';
import { resolvePreset } from '../src/core/presets.js';
import { parseOptions } from '../src/api/options.js';

describe('presets', () => {
  it('exposes the built-in presets', () => {
    expect(resolvePreset('store-product')?.fields).toMatchObject({
      removeBackground: true,
      backgroundMode: 'solid',
      background: '#ffffff',
      width: 1200,
      height: 1200,
      fit: 'inside',
      format: 'webp',
      quality: 82,
    });
    expect(resolvePreset('web-optimize')?.fields.longestEdge).toBe(2000);
    expect(resolvePreset('icon-pack')?.fields.format).toBe('ico');
    expect(resolvePreset('thumbnail')?.fields.longestEdge).toBe(400);
    expect(resolvePreset('missing')).toBeUndefined();
  });

  it('expands a preset into validated conversion options', () => {
    const options = parseOptions({ preset: 'store-product' });
    expect(options).toMatchObject({
      preset: 'store-product',
      removeBackground: true,
      backgroundMode: 'solid',
      background: '#ffffff',
      width: 1200,
      height: 1200,
      fit: 'inside',
      format: 'webp',
      quality: 82,
    });
  });

  it('lets explicit fields override preset fields', () => {
    const options = parseOptions({
      preset: 'store-product',
      format: 'jpeg',
      quality: '95',
      backgroundMode: 'transparent',
      width: '800',
    });

    expect(options.format).toBe('jpeg');
    expect(options.quality).toBe(95);
    expect(options.backgroundMode).toBe('transparent');
    expect(options.width).toBe(800);
    expect(options.height).toBe(1200);
  });

  it('lets per-file overrides win over the preset', () => {
    const options = parseOptions({ preset: 'web-optimize' }, { format: 'avif', quality: '60' });
    expect(options.format).toBe('avif');
    expect(options.quality).toBe(60);
    expect(options.longestEdge).toBe(2000);
  });

  it('rejects unknown presets with a clear error', () => {
    try {
      parseOptions({ preset: 'nope' });
      throw new Error('expected parseOptions to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('UNKNOWN_PRESET');
      expect((error as AppError).statusCode).toBe(400);
    }
  });
});
