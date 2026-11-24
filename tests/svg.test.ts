import { describe, expect, it } from 'vitest';
import { convertImage, type ConvertOptions } from '../src/core/convert.js';
import { AppError } from '../src/core/errors.js';
import { sanitizeSvg } from '../src/core/svg.js';
import { makeSvg } from './helpers/images.js';

const options: ConvertOptions = {
  format: 'png',
  quality: 82,
  lossless: false,
  fit: 'inside',
  withoutEnlargement: true,
  background: '#ffffff',
  autoOrient: true,
  keepMetadata: false,
};

describe('sanitizeSvg', () => {
  it('removes scripts, event handlers, styles and external references', () => {
    const dirty = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">
        <script>alert(2)</script>
        <style>@import url(https://evil.example/x.css);</style>
        <rect width="10" height="10" style="fill:url(https://evil.example/x)" onclick="alert(3)"/>
        <image href="https://evil.example/pixel.png" width="10" height="10"/>
        <animate attributeName="href" to="https://evil.example/animate.png" dur="1s"/>
        <use xlink:href="#safe"/>
        <rect id="safe" width="5" height="5" fill="url(#gradient)"/>
      </svg>`,
      'utf8',
    );

    const clean = sanitizeSvg(dirty).toString('utf8');

    expect(clean).not.toMatch(/script/i);
    expect(clean).not.toMatch(/animate/i);
    expect(clean).not.toMatch(/onload|onclick/i);
    expect(clean).not.toMatch(/style=/i);
    expect(clean).not.toMatch(/evil\.example/i);
    expect(clean).toContain('xlink:href="#safe"');
    expect(clean).toContain('fill="url(#gradient)"');
  });

  it('rejects XML entities and non-SVG documents', () => {
    const entity = Buffer.from(
      `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&xxe;</svg>`,
      'utf8',
    );
    expect(() => sanitizeSvg(entity)).toThrowError(AppError);

    const html = Buffer.from('<html><body>hello</body></html>', 'utf8');
    expect(() => sanitizeSvg(html)).toThrowError(AppError);
  });

  it('rasterizes a sanitized SVG', async () => {
    const result = await convertImage(makeSvg(40, 20), options, { maxPixels: 10_000_000 });
    expect(result.inputFormat.id).toBe('svg');
    expect(result.outputFormat.id).toBe('png');
    expect(result.width).toBe(40);
    expect(result.height).toBe(20);
  });
});
