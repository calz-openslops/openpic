import { describe, expect, it } from 'vitest';
import {
  detectFormat,
  listInputFormats,
  listOutputFormats,
  resolveFormat,
} from '../src/core/formats.js';
import {
  makeAvif,
  makeGif,
  makeJpeg,
  makePng,
  makeSvg,
  makeTiff,
  makeWebp,
} from './helpers/images.js';

describe('format detection', () => {
  it('detects the sharp fast-path formats from magic bytes', async () => {
    await expect(detectFormat(await makeJpeg())?.id).toBe('jpeg');
    await expect(detectFormat(await makePng())?.id).toBe('png');
    await expect(detectFormat(await makeWebp())?.id).toBe('webp');
    await expect(detectFormat(await makeAvif())?.id).toBe('avif');
    await expect(detectFormat(await makeGif())?.id).toBe('gif');
    await expect(detectFormat(await makeTiff())?.id).toBe('tiff');
  });

  it('detects SVG text with an XML declaration and comments', () => {
    const svg = Buffer.from(
      `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
       <!-- a comment -->
       <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>`,
      'utf8',
    );
    expect(detectFormat(makeSvg())?.id).toBe('svg');
    expect(detectFormat(svg)?.id).toBe('svg');
  });

  it('does not treat HTML docs or random bytes as images', () => {
    expect(detectFormat(Buffer.from('<!DOCTYPE html><html><svg></svg></html>'))).toBeUndefined();
    expect(detectFormat(Buffer.from('hello world'))).toBeUndefined();
    expect(detectFormat(Buffer.alloc(0))).toBeUndefined();
  });

  it('resolves ids, extensions and MIME types', () => {
    expect(resolveFormat('jpeg')?.id).toBe('jpeg');
    expect(resolveFormat('JPG')?.id).toBe('jpeg');
    expect(resolveFormat('.tif')?.id).toBe('tiff');
    expect(resolveFormat('image/webp')?.id).toBe('webp');
    expect(resolveFormat('nope')).toBeUndefined();
  });

  it('exposes SVG as input only', () => {
    const inputIds = listInputFormats().map((format) => format.id);
    const outputIds = listOutputFormats().map((format) => format.id);

    expect(inputIds).toContain('svg');
    expect(outputIds).not.toContain('svg');
    expect(outputIds).toEqual(['webp', 'avif', 'jpeg', 'png', 'gif', 'tiff']);
  });
});
