import { readFile } from 'node:fs/promises';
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

  it('exposes SVG and PSD as input only', () => {
    const inputIds = listInputFormats().map((format) => format.id);
    const outputIds = listOutputFormats().map((format) => format.id);

    expect(inputIds).toContain('svg');
    expect(inputIds).toContain('psd');
    expect(outputIds).not.toContain('svg');
    expect(outputIds).not.toContain('psd');
    expect(outputIds).toEqual([
      'webp',
      'avif',
      'jpeg',
      'png',
      'gif',
      'tiff',
      'bmp',
      'ico',
      'icns',
      'jxl',
      'jp2',
      'tga',
    ]);
  });

  it('detects wide and RAW formats', () => {
    expect(resolveFormat('heic')?.engine).toBe('imagemagick');
    expect(resolveFormat('dng')?.engine).toBe('raw');
    expect(resolveFormat('nef')?.engine).toBe('raw');
    expect(resolveFormat('ico')?.supportsMultiSize).toBe(true);
    expect(resolveFormat('icns')?.canRead).toBe(false);
  });

  it('detects committed HEIC, DNG, ICO and animated GIF fixtures', async () => {
    const [heic, dng, ico, gif] = await Promise.all([
      readFile(new URL('../scripts/fixtures/sample.heic', import.meta.url)),
      readFile(new URL('../scripts/fixtures/sample.dng', import.meta.url)),
      readFile(new URL('../scripts/fixtures/sample.ico', import.meta.url)),
      readFile(new URL('../scripts/fixtures/animated.gif', import.meta.url)),
    ]);

    expect(detectFormat(heic)?.id).toBe('heic');
    expect(detectFormat(dng)?.id).toBe('dng');
    expect(detectFormat(ico)?.id).toBe('ico');
    expect(detectFormat(gif)?.id).toBe('gif');
  });

  it('detects wide-format magic bytes without decoding', () => {
    const bmp = Buffer.alloc(26);
    bmp.write('BM', 0, 'latin1');

    const tga = Buffer.alloc(18);
    tga[2] = 2;
    tga.writeUInt16LE(16, 12);
    tga.writeUInt16LE(16, 14);
    tga[16] = 24;

    const psd = Buffer.alloc(8);
    psd.write('8BPS', 0, 'latin1');
    psd.writeUInt16BE(1, 4);

    const pcx = Buffer.alloc(128);
    pcx[0] = 0x0a;
    pcx[1] = 0x05;
    pcx[2] = 0x01;
    pcx[3] = 0x08;

    expect(detectFormat(bmp)?.id).toBe('bmp');
    expect(detectFormat(tga)?.id).toBe('tga');
    expect(detectFormat(Buffer.from('DDS '))?.id).toBe('dds');
    expect(detectFormat(Buffer.from('8BPS'))?.id).toBeUndefined();
    expect(detectFormat(psd)?.id).toBe('psd');
    expect(detectFormat(pcx)?.id).toBe('pcx');
    expect(detectFormat(Buffer.from('P6\n2 2\n255\n'))?.id).toBe('pnm');
    expect(detectFormat(Buffer.from('/* XPM */\nstatic char *x[] = {'))?.id).toBe('xpm');
    expect(
      detectFormat(
        Buffer.from([0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
      )?.id,
    ).toBe('jxl');
    expect(
      detectFormat(
        Buffer.from([0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
      )?.id,
    ).toBe('jp2');
  });
});
