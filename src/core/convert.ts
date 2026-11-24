import sharp, { type Sharp } from 'sharp';
import { AppError, isAppError } from './errors.js';
import { detectFormat, resolveFormat, type FormatSpec } from './formats.js';
import { planResize, type Fit } from './resize.js';
import { sanitizeSvg } from './svg.js';

export interface ConversionLimits {
  readonly maxPixels: number;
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

  try {
    const source = inputFormat.id === 'svg' ? sanitizeSvg(input) : input;
    const pipeline = sharp(source, {
      limitInputPixels: limits.maxPixels,
      animated: false,
      failOn: 'error',
      density: 72,
    });

    const metadata = await pipeline.metadata();
    if (!metadata.width || !metadata.height) {
      throw new AppError('INVALID_IMAGE', 'The image has no readable dimensions', 422);
    }

    if (metadata.width * metadata.height > limits.maxPixels) {
      throw new AppError('IMAGE_TOO_LARGE', 'The image exceeds the configured pixel limit', 413);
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

    let image = pipeline;

    if (options.autoOrient) {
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

    image = outputPipeline(image, options, outputFormat);

    const { data, info } = await image.toBuffer({ resolveWithObject: true });

    if (info.width * info.height > limits.maxPixels) {
      throw new AppError(
        'OUTPUT_TOO_LARGE',
        'The converted image exceeds the configured pixel limit',
        413,
      );
    }

    const warnings: string[] = [];
    if (metadata.pages !== undefined && metadata.pages > 1) {
      warnings.push('only-first-frame');
    }

    return {
      data,
      inputFormat,
      outputFormat,
      inputBytes: input.length,
      outputBytes: data.length,
      width: info.width,
      height: info.height,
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
