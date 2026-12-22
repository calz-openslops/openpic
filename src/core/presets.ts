import type { BackgroundMode, BackgroundModel } from './background.js';
import type { Fit } from './resize.js';

export interface PresetFields {
  readonly format?: string;
  readonly quality?: number;
  readonly lossless?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly percentage?: number;
  readonly longestEdge?: number;
  readonly fit?: Fit;
  readonly withoutEnlargement?: boolean;
  readonly background?: string;
  readonly autoOrient?: boolean;
  readonly keepMetadata?: boolean;
  readonly removeBackground?: boolean;
  readonly backgroundMode?: BackgroundMode;
  readonly backgroundModel?: BackgroundModel;
  readonly alphaMatting?: boolean;
  readonly sizes?: readonly number[];
}

export interface PresetSpec {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly fields: PresetFields;
}

/**
 * Presets are ordinary option bundles. Explicit request fields always win over
 * preset fields, so callers can start from a preset and tweak one value.
 */
export const PRESETS: readonly PresetSpec[] = [
  {
    id: 'store-product',
    label: 'Store product',
    description: 'Remove the background, place the subject on white, fit 1200×1200 and write WebP.',
    fields: {
      removeBackground: true,
      backgroundMode: 'solid',
      background: '#ffffff',
      width: 1200,
      height: 1200,
      fit: 'inside',
      format: 'webp',
      quality: 88,
    },
  },
  {
    id: 'web-optimize',
    label: 'Web optimize',
    description: 'Auto-orient, strip metadata, cap the longest edge at 2000px and write WebP.',
    fields: {
      autoOrient: true,
      keepMetadata: false,
      longestEdge: 2000,
      withoutEnlargement: true,
      format: 'webp',
      quality: 80,
    },
  },
  {
    id: 'icon-pack',
    label: 'Icon pack',
    description: 'Write a multi-size ICO bundle.',
    fields: {
      format: 'ico',
    },
  },
  {
    id: 'thumbnail',
    label: 'Thumbnail',
    description: 'Cap the longest edge at 400px and write a compact WebP.',
    fields: {
      longestEdge: 400,
      withoutEnlargement: true,
      format: 'webp',
      quality: 75,
    },
  },
];

export function resolvePreset(id: string): PresetSpec | undefined {
  return PRESETS.find((preset) => preset.id === id);
}
