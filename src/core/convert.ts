import sharp, { type Sharp } from 'sharp';
import type { BackgroundMode, BackgroundModel, BackgroundRemovalService } from './background.js';
import { decodeWide, encodeWide, type MagickLimits } from './engines/magick.js';
import { AppError, isAppError } from './errors.js';
import { detectFormat, resolveFormat, type FormatSpec } from './formats.js';
import { buildIcns, buildIco, type IconImage } from './icon.js';
import { planResize, type Fit } from './resize.js';
import { sanitizeSvg } from './svg.js';

export interface ConversionLimits {
  readonly maxPixels: number;
  readonly timeoutSeconds?: number;
  readonly backgroundRemover?: BackgroundRemovalService;
  readonly backgroundTimeoutSeconds?: number;
  readonly defaultBackgroundModel?: BackgroundModel;
}

export interface ConvertOptions {
  readonly format: string;
  readonly quality: number;
  readonly lossless: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly percentage?: number;
  readonly longestEdge?: number;
  readonly fit: Fit;
  readonly withoutEnlargement: boolean;
  readonly background: string;
  readonly autoOrient: boolean;
  readonly keepMetadata: boolean;
  readonly sizes?: readonly number[];
  readonly removeBackground?: boolean;
  readonly backgroundMode?: BackgroundMode;
  readonly backgroundModel?: BackgroundModel;
  readonly preset?: string;
}

export interface ConversionResult {
  readonly data: Buffer;
  readonly inputFormat: FormatSpec;
  readonly outputFormat: FormatSpec;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly width: number;
  readonly height: number;
  readonly warnings: readonly string[];
  readonly durationMs: number;
}

const SHARP_OUTPUTS = new Set(['jpeg', 'png', 'webp', 'avif', 'gif', 'tiff']);
const MAGICK_OUTPUTS = new Set(['bmp', 'tga', 'jxl', 'jp2']);
const ICON_OUTPUTS = new Set(['ico', 'icns']);

function magickLimits(limits: ConversionLimits): MagickLimits {
  return {
    maxPixels: limits.maxPixels,
    timeoutMs: Math.max(1, Math.round((limits.timeoutSeconds ?? 60) * 1000)),
  };
}

function isPixelLimitError(message: string): boolean {
  return /pixel limit|image exceeds|too large/i.test(message);
}

function isUnsupportedError(message: string): boolean {
  return /unsupported image format|input buffer contains unsupported/i.test(message);
}

function isDecodeError(message: string): boolean {
  return /corrupt|truncated|premature|invalid|unexpected|bad seek|vips|jpeg|png|gif|tiff|webp|heif/i.test(
    message,
  );
}

/**
 * Renders the first frame as an oriented 8-bit sRGB PNG for the background
 * remover. Wide inputs were already oriented by ImageMagick.
 */
async function prepareForBackground(
  source: Buffer,
  options: ConvertOptions,
  limits: ConversionLimits,
  orientationApplied: boolean,
): Promise<Buffer> {
  let image = sharp(source, {
    limitInputPixels: limits.maxPixels,
    animated: false,
    failOn: 'error',
    density: 72,
  });

  if (options.autoOrient && !orientationApplied) image = image.rotate();

  return image.toColourspace('srgb').png().toBuffer();
}

async function applyBackgroundMode(
  cutout: Buffer,
  original: Buffer,
  options: ConvertOptions,
): Promise<Buffer> {
  switch (options.backgroundMode ?? 'transparent') {
    case 'transparent':
      return cutout;
    case 'solid':
      return sharp(cutout).flatten({ background: options.background }).png().toBuffer();
    case 'blur': {
      const blurred = await sharp(original)
        .flatten({ background: options.background })
        .blur(18)
        .toBuffer();
      return sharp(blurred)
        .composite([{ input: cutout }])
        .png()
        .toBuffer();
    }
    default:
      return cutout;
  }
}

function outputPipeline(image: Sharp, options: ConvertOptions, format: FormatSpec): Sharp {
  switch (format.id) {
    case 'jpeg':
      return image.jpeg({ quality: options.quality, mozjpeg: true });
    case 'png':
      return image.png({ compressionLevel: 9, adaptiveFiltering: true });
    case 'webp':
      return image.webp({
        quality: options.quality,
        lossless: options.lossless,
        effort: 4,
      });
    case 'avif':
      return image.avif({
        quality: options.quality,
        lossless: options.lossless,
        effort: 4,
      });
    case 'gif':
      return image.gif({ effort: 7 });
    case 'tiff':
      return image.tiff({ compression: 'lzw' });
    default:
      throw new AppError(
        'UNSUPPORTED_OUTPUT_FORMAT',
        `Writing ${format.label} is not supported`,
        400,
      );
  }
}

function resolveIconSizes(
  format: FormatSpec,
  requested: readonly number[] | undefined,
  warnings: string[],
): number[] {
  const supported = format.iconSizes ?? [];
  const defaults = format.defaultSizes ?? supported;
  const candidates = requested && requested.length > 0 ? requested : defaults;
  const unique = [...new Set(candidates)];
  const valid = unique.filter((size) => supported.includes(size));
  const invalid = unique.filter((size) => !supported.includes(size));

  if (invalid.length > 0) {
    warnings.push(`icon-size-unsupported:${invalid.join(',')}`);
  }
  if (valid.length === 0) {
    throw new AppError(
      'INVALID_ICON_SIZES',
      `${format.label} supports sizes ${supported.join(', ')}`,
      400,
    );
  }

  return valid.sort((a, b) => b - a);
}

async function buildIconBundle(
  base: Buffer,
  format: FormatSpec,
  sizes: readonly number[],
): Promise<{ data: Buffer; width: number; height: number }> {
  const images: IconImage[] = await Promise.all(
    sizes.map(async (size) => {
      const png = await sharp(base)
        .ensureAlpha()
        .resize({
          width: size,
          height: size,
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png({ compressionLevel: 9 })
        .toBuffer();
      return { size, png };
    }),
  );

  const data = format.id === 'ico' ? buildIco(images) : buildIcns(images);
  const largest = Math.max(...sizes);
  return { data, width: largest, height: largest };
}

export async function convertImage(
  input: Buffer,
  options: ConvertOptions,
  limits: ConversionLimits,
): Promise<ConversionResult> {
  const inputFormat = detectFormat(input);
  if (!inputFormat) {
    throw new AppError('UNSUPPORTED_FORMAT', 'Unsupported or unrecognized image format', 415);
  }

  const outputFormat = resolveFormat(options.format);
  if (!outputFormat?.canWrite) {
    throw new AppError(
      'UNSUPPORTED_OUTPUT_FORMAT',
      `Output format "${options.format}" is not supported`,
      400,
    );
  }

  if (options.lossless && !outputFormat.supportsLossless) {
    throw new AppError(
      'LOSSLESS_NOT_SUPPORTED',
      `${outputFormat.label} does not support lossless output`,
      400,
    );
  }

  const startedAt = performance.now();
  const magick = magickLimits(limits);

  try {
    const wideInput = inputFormat.engine !== 'sharp';
    let orientationApplied = wideInput;
    let source = input;

    if (inputFormat.id === 'svg') {
      source = sanitizeSvg(input);
    } else if (wideInput) {
      source = await decodeWide(input, inputFormat, {
        autoOrient: options.autoOrient,
        keepMetadata: options.keepMetadata,
        limits: magick,
      });
    }

    const probe = sharp(source, {
      limitInputPixels: limits.maxPixels,
      animated: false,
      failOn: 'error',
      density: 72,
    });

    const metadata = await probe.metadata();
    if (!metadata.width || !metadata.height) {
      throw new AppError('INVALID_IMAGE', 'The image has no readable dimensions', 422);
    }

    const pages = metadata.pages ?? 1;
    if (metadata.width * metadata.height * pages > limits.maxPixels) {
      throw new AppError('IMAGE_TOO_LARGE', 'The image exceeds the configured pixel limit', 413);
    }

    const warnings: string[] = [];
    const animatedInput = pages > 1;
    const preserveAnimation =
      !options.removeBackground &&
      animatedInput &&
      (outputFormat.id === 'gif' || outputFormat.id === 'webp');

    if (animatedInput && !preserveAnimation) {
      warnings.push('only-first-frame');
    }

    if (options.removeBackground) {
      if (!limits.backgroundRemover) {
        throw new AppError(
          'BACKGROUND_UNAVAILABLE',
          'Background removal is not configured on this server',
          503,
        );
      }

      const prepared = await prepareForBackground(source, options, limits, orientationApplied);
      const model = options.backgroundModel ?? limits.defaultBackgroundModel ?? 'isnet-general-use';
      const cutout = await limits.backgroundRemover.remove(prepared, {
        model,
        timeoutMs: Math.max(1, (limits.backgroundTimeoutSeconds ?? 180) * 1000),
      });

      source = await applyBackgroundMode(cutout, prepared, options);
      orientationApplied = true;
    }

    if (ICON_OUTPUTS.has(outputFormat.id)) {
      if (animatedInput) {
        warnings.push('only-first-frame');
      }

      const resizeRequested =
        options.width !== undefined ||
        options.height !== undefined ||
        options.percentage !== undefined ||
        options.longestEdge !== undefined;
      if (resizeRequested) warnings.push('icon-resize-ignored');

      let basePipeline = sharp(source, {
        limitInputPixels: limits.maxPixels,
        animated: false,
        failOn: 'error',
        density: 72,
      });

      if (options.autoOrient && !orientationApplied) basePipeline = basePipeline.rotate();
      basePipeline = basePipeline.toColourspace('srgb');
      if (options.keepMetadata) basePipeline = basePipeline.withMetadata();

      const base = await basePipeline.png().toBuffer();
      const sizes = resolveIconSizes(outputFormat, options.sizes, warnings);
      const largestSourceEdge = Math.max(metadata.width, metadata.height);
      const upscaled = sizes.filter((size) => size > largestSourceEdge);
      if (upscaled.length > 0) warnings.push(`icon-upscaled:${upscaled.join(',')}`);

      const bundle = await buildIconBundle(base, outputFormat, sizes);

      return {
        data: bundle.data,
        inputFormat,
        outputFormat,
        inputBytes: input.length,
        outputBytes: bundle.data.length,
        width: bundle.width,
        height: bundle.height,
        warnings: [...new Set(warnings)],
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    const plan = planResize(
      {
        width: metadata.width,
        height: metadata.height,
        orientation: metadata.orientation,
      },
      {
        width: options.width,
        height: options.height,
        percentage: options.percentage,
        longestEdge: options.longestEdge,
        fit: options.fit,
        withoutEnlargement: options.withoutEnlargement,
        autoOrient: options.autoOrient,
      },
      limits.maxPixels,
    );

    let image = sharp(source, {
      limitInputPixels: limits.maxPixels,
      animated: preserveAnimation,
      failOn: 'error',
      density: 72,
    });

    // Wide inputs were already oriented by ImageMagick, and background removal
    // receives an already-oriented PNG. Sharp inputs still need their EXIF
    // orientation applied.
    if (options.autoOrient && !orientationApplied) {
      image = image.rotate();
    }

    if (plan) {
      image = image.resize({
        width: plan.width,
        height: plan.height,
        fit: plan.fit,
        withoutEnlargement: plan.withoutEnlargement,
        background: options.background,
      });
    }

    if (!outputFormat.supportsAlpha) {
      image = image.flatten({ background: options.background });
    }

    image = image.toColourspace('srgb');

    if (options.keepMetadata) {
      image = image.withMetadata();
    }

    if (MAGICK_OUTPUTS.has(outputFormat.id)) {
      const { data: png, info } = await image.png().toBuffer({ resolveWithObject: true });
      const data = await encodeWide(png, outputFormat, {
        quality: options.quality,
        lossless: options.lossless,
        limits: magick,
      });

      if (info.width * (info.pageHeight ?? info.height) > limits.maxPixels) {
        throw new AppError(
          'OUTPUT_TOO_LARGE',
          'The converted image exceeds the configured pixel limit',
          413,
        );
      }

      return {
        data,
        inputFormat,
        outputFormat,
        inputBytes: input.length,
        outputBytes: data.length,
        width: info.width,
        height: info.pageHeight ?? info.height,
        warnings,
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    if (!SHARP_OUTPUTS.has(outputFormat.id)) {
      throw new AppError(
        'UNSUPPORTED_OUTPUT_FORMAT',
        `Writing ${outputFormat.label} is not supported`,
        400,
      );
    }

    const { data, info } = await outputPipeline(image, options, outputFormat).toBuffer({
      resolveWithObject: true,
    });

    const outputHeight = info.pageHeight ?? info.height;
    if (info.width * outputHeight > limits.maxPixels) {
      throw new AppError(
        'OUTPUT_TOO_LARGE',
        'The converted image exceeds the configured pixel limit',
        413,
      );
    }

    return {
      data,
      inputFormat,
      outputFormat,
      inputBytes: input.length,
      outputBytes: data.length,
      width: info.width,
      height: outputHeight,
      warnings,
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (error) {
    if (isAppError(error)) throw error;

    const message = error instanceof Error ? error.message : String(error);
    if (isPixelLimitError(message)) {
      throw new AppError('IMAGE_TOO_LARGE', 'The image exceeds the configured pixel limit', 413);
    }
    if (isUnsupportedError(message)) {
      throw new AppError('UNSUPPORTED_FORMAT', 'Unsupported or unrecognized image format', 415);
    }
    if (isDecodeError(message)) {
      throw new AppError('INVALID_IMAGE', 'The image could not be decoded', 422);
    }

    throw new AppError('CONVERSION_FAILED', 'Image conversion failed', 500);
  }
}
