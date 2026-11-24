import { AppError } from './errors.js';

export type Fit = 'cover' | 'contain' | 'inside' | 'fill' | 'outside';

export const FITS: readonly Fit[] = ['cover', 'contain', 'inside', 'fill', 'outside'];

export interface ResizeInput {
  readonly width: number;
  readonly height: number;
  readonly orientation?: number;
}

export interface ResizeOptions {
  readonly width?: number;
  readonly height?: number;
  readonly percentage?: number;
  readonly longestEdge?: number;
  readonly fit: Fit;
  readonly withoutEnlargement: boolean;
  readonly autoOrient: boolean;
}

export interface ResizePlan {
  readonly width?: number;
  readonly height?: number;
  readonly fit: Fit;
  readonly withoutEnlargement: boolean;
  readonly targetWidth: number;
  readonly targetHeight: number;
}

interface Dimensions {
  readonly width: number;
  readonly height: number;
}

function dimensionsFor(input: ResizeInput, autoOrient: boolean): Dimensions {
  const orientation = input.orientation ?? 1;
  if (autoOrient && orientation >= 5 && orientation <= 8) {
    return { width: input.height, height: input.width };
  }
  return { width: input.width, height: input.height };
}

function scaled(width: number, height: number, scale: number): Dimensions {
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function assertPixels(width: number, height: number, maxPixels: number): void {
  if (width * height > maxPixels) {
    throw new AppError(
      'OUTPUT_TOO_LARGE',
      'The requested output dimensions exceed the configured pixel limit',
      413,
      { maxPixels, requestedPixels: width * height },
    );
  }
}

export function planResize(
  input: ResizeInput,
  options: ResizeOptions,
  maxPixels: number,
): ResizePlan | undefined {
  if (
    options.width === undefined &&
    options.height === undefined &&
    options.percentage === undefined &&
    options.longestEdge === undefined
  ) {
    return undefined;
  }

  const source = dimensionsFor(input, options.autoOrient);

  if (options.percentage !== undefined) {
    const scale = options.percentage / 100;
    if (options.withoutEnlargement && scale > 1) return undefined;
    const target = scaled(source.width, source.height, scale);
    assertPixels(target.width, target.height, maxPixels);
    return {
      width: target.width,
      height: target.height,
      fit: 'inside',
      withoutEnlargement: options.withoutEnlargement,
      targetWidth: target.width,
      targetHeight: target.height,
    };
  }

  if (options.longestEdge !== undefined) {
    const longest = Math.max(source.width, source.height);
    const scale = options.longestEdge / longest;
    if (options.withoutEnlargement && scale >= 1) return undefined;
    const target = scaled(source.width, source.height, scale);
    assertPixels(target.width, target.height, maxPixels);
    return {
      width: target.width,
      height: target.height,
      fit: 'inside',
      withoutEnlargement: options.withoutEnlargement,
      targetWidth: target.width,
      targetHeight: target.height,
    };
  }

  const { width: requestedWidth, height: requestedHeight, fit } = options;

  if (requestedWidth !== undefined && requestedHeight !== undefined) {
    switch (fit) {
      case 'inside':
      case 'contain': {
        const scale = Math.min(requestedWidth / source.width, requestedHeight / source.height);
        if (options.withoutEnlargement && scale >= 1) return undefined;
        const target = scaled(source.width, source.height, scale);
        const targetWidth = fit === 'contain' ? requestedWidth : target.width;
        const targetHeight = fit === 'contain' ? requestedHeight : target.height;
        assertPixels(targetWidth, targetHeight, maxPixels);
        return {
          width: requestedWidth,
          height: requestedHeight,
          fit,
          withoutEnlargement: options.withoutEnlargement,
          targetWidth,
          targetHeight,
        };
      }
      case 'cover': {
        const scale = Math.max(requestedWidth / source.width, requestedHeight / source.height);
        if (options.withoutEnlargement && scale >= 1) return undefined;
        const intermediate = scaled(source.width, source.height, scale);
        assertPixels(intermediate.width, intermediate.height, maxPixels);
        assertPixels(requestedWidth, requestedHeight, maxPixels);
        return {
          width: requestedWidth,
          height: requestedHeight,
          fit,
          withoutEnlargement: options.withoutEnlargement,
          targetWidth: requestedWidth,
          targetHeight: requestedHeight,
        };
      }
      case 'fill': {
        if (
          options.withoutEnlargement &&
          requestedWidth >= source.width &&
          requestedHeight >= source.height
        ) {
          return undefined;
        }
        assertPixels(requestedWidth, requestedHeight, maxPixels);
        return {
          width: requestedWidth,
          height: requestedHeight,
          fit,
          withoutEnlargement: options.withoutEnlargement,
          targetWidth: requestedWidth,
          targetHeight: requestedHeight,
        };
      }
      case 'outside': {
        const scale = Math.max(requestedWidth / source.width, requestedHeight / source.height);
        if (options.withoutEnlargement && scale >= 1) return undefined;
        const target = scaled(source.width, source.height, scale);
        assertPixels(target.width, target.height, maxPixels);
        return {
          width: requestedWidth,
          height: requestedHeight,
          fit,
          withoutEnlargement: options.withoutEnlargement,
          targetWidth: target.width,
          targetHeight: target.height,
        };
      }
    }
  }

  const requested = requestedWidth ?? requestedHeight;
  if (requested === undefined) return undefined;

  const sourceDimension = requestedWidth !== undefined ? source.width : source.height;
  const scale = requested / sourceDimension;
  if (options.withoutEnlargement && scale >= 1) return undefined;
  const target = scaled(source.width, source.height, scale);
  assertPixels(target.width, target.height, maxPixels);

  return {
    width: requestedWidth,
    height: requestedHeight,
    fit,
    withoutEnlargement: options.withoutEnlargement,
    targetWidth: target.width,
    targetHeight: target.height,
  };
}
