import { describe, expect, it } from 'vitest';
import { AppError } from '../src/core/errors.js';
import { planResize, type ResizeOptions } from '../src/core/resize.js';

const base: ResizeOptions = {
  fit: 'inside',
  withoutEnlargement: true,
  autoOrient: true,
};

const source = { width: 2000, height: 1000 };

describe('planResize', () => {
  it('returns undefined when no resize was requested', () => {
    expect(planResize(source, base, 100_000_000)).toBeUndefined();
  });

  it('scales by percentage', () => {
    const plan = planResize(source, { ...base, percentage: 50 }, 100_000_000);
    expect(plan).toMatchObject({ targetWidth: 1000, targetHeight: 500, fit: 'inside' });
  });

  it('does not enlarge by percentage by default', () => {
    expect(planResize(source, { ...base, percentage: 200 }, 100_000_000)).toBeUndefined();
    const plan = planResize(
      source,
      { ...base, percentage: 200, withoutEnlargement: false },
      100_000_000,
    );
    expect(plan).toMatchObject({ targetWidth: 4000, targetHeight: 2000 });
  });

  it('resizes to a longest edge', () => {
    const plan = planResize(source, { ...base, longestEdge: 500 }, 100_000_000);
    expect(plan).toMatchObject({ targetWidth: 500, targetHeight: 250 });
  });

  it('does not enlarge to a longest edge by default', () => {
    expect(planResize(source, { ...base, longestEdge: 4000 }, 100_000_000)).toBeUndefined();
  });

  it('handles a single width or height', () => {
    const byWidth = planResize(source, { ...base, width: 500 }, 100_000_000);
    expect(byWidth).toMatchObject({ width: 500, targetWidth: 500, targetHeight: 250 });

    const byHeight = planResize(source, { ...base, height: 500 }, 100_000_000);
    expect(byHeight).toMatchObject({ height: 500, targetWidth: 1000, targetHeight: 500 });
  });

  it('implements each fit mode', () => {
    const input = { ...base, width: 500, height: 500 };

    expect(planResize(source, { ...input, fit: 'inside' }, 100_000_000)).toMatchObject({
      targetWidth: 500,
      targetHeight: 250,
    });
    expect(planResize(source, { ...input, fit: 'cover' }, 100_000_000)).toMatchObject({
      targetWidth: 500,
      targetHeight: 500,
    });
    expect(planResize(source, { ...input, fit: 'contain' }, 100_000_000)).toMatchObject({
      targetWidth: 500,
      targetHeight: 500,
    });
    expect(planResize(source, { ...input, fit: 'fill' }, 100_000_000)).toMatchObject({
      targetWidth: 500,
      targetHeight: 500,
    });
    expect(planResize(source, { ...input, fit: 'outside' }, 100_000_000)).toMatchObject({
      targetWidth: 1000,
      targetHeight: 500,
    });
  });

  it('does not enlarge cover, contain or fill boxes by default', () => {
    expect(
      planResize(source, { ...base, width: 3000, height: 3000, fit: 'contain' }, 100_000_000),
    ).toBeUndefined();
    expect(
      planResize(source, { ...base, width: 3000, height: 3000, fit: 'fill' }, 100_000_000),
    ).toBeUndefined();
    expect(
      planResize(source, { ...base, width: 5000, height: 5000, fit: 'cover' }, 100_000_000),
    ).toBeUndefined();
  });

  it('swaps dimensions for EXIF orientations 5-8 when auto-orient is on', () => {
    const portrait = { width: 2000, height: 1000, orientation: 6 };
    const oriented = planResize(portrait, { ...base, longestEdge: 500 }, 100_000_000);
    expect(oriented).toMatchObject({ targetWidth: 250, targetHeight: 500 });

    const raw = planResize(portrait, { ...base, longestEdge: 500, autoOrient: false }, 100_000_000);
    expect(raw).toMatchObject({ targetWidth: 500, targetHeight: 250 });
  });

  it('rejects an output above the pixel limit', () => {
    expect(() => planResize(source, { ...base, width: 500, height: 500 }, 100_000)).toThrowError(
      AppError,
    );

    try {
      planResize(source, { ...base, width: 500, height: 500 }, 100_000);
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('OUTPUT_TOO_LARGE');
      expect((error as AppError).statusCode).toBe(413);
    }
  });
});
