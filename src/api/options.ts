import { z } from 'zod';
import { BACKGROUND_MODELS, BACKGROUND_MODES } from '../core/background.js';
import type { ConvertOptions } from '../core/convert.js';
import { AppError } from '../core/errors.js';
import { resolvePreset, type PresetFields } from '../core/presets.js';

const emptyToUndefined = (value: unknown): unknown =>
  value === undefined || value === '' ? undefined : value;

const booleanField = z.preprocess((value) => {
  if (value === undefined || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

const optionalDimension = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1).max(50_000).optional(),
);

const optionalPercentage = z.preprocess(
  emptyToUndefined,
  z.coerce.number().min(1).max(1_000).optional(),
);

const optionalSizes = z.preprocess(
  (value) => {
    if (value === undefined || value === '') return undefined;
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .map((part) => Number(part));
    }
    return value;
  },
  z.array(z.coerce.number().int().min(1).max(1_024)).min(1).max(16).optional(),
);

const convertFieldsSchema = z
  .object({
    format: z.preprocess(emptyToUndefined, z.string().trim().min(1).default('webp')),
    quality: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(82)),
    lossless: booleanField.default(false),
    width: optionalDimension,
    height: optionalDimension,
    percentage: optionalPercentage,
    longestEdge: optionalDimension,
    fit: z.preprocess(
      emptyToUndefined,
      z.enum(['cover', 'contain', 'inside', 'fill', 'outside']).default('inside'),
    ),
    withoutEnlargement: booleanField.default(true),
    background: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .regex(/^#[0-9a-f]{3}([0-9a-f]{3})?$/i, 'Use a hex color such as #ffffff')
        .default('#ffffff'),
    ),
    autoOrient: booleanField.default(true),
    keepMetadata: booleanField.default(false),
    sizes: optionalSizes,
    removeBackground: booleanField.default(false),
    backgroundMode: z.preprocess(
      emptyToUndefined,
      z.enum([...BACKGROUND_MODES]).default('transparent'),
    ),
    backgroundModel: z.preprocess(emptyToUndefined, z.enum([...BACKGROUND_MODELS]).optional()),
    alphaMatting: booleanField.default(false),
    preset: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  })
  .strict()
  .superRefine((value, context) => {
    const modes = [
      value.width !== undefined || value.height !== undefined,
      value.percentage !== undefined,
      value.longestEdge !== undefined,
    ].filter(Boolean).length;

    if (modes > 1) {
      context.addIssue({
        code: 'custom',
        message: 'Use only one resize mode: width/height, percentage, or longestEdge',
        path: ['percentage'],
      });
    }
  });

export function parseOptions(
  fields: Readonly<Record<string, string>>,
  overrides: Readonly<Record<string, string>> = {},
): ConvertOptions {
  const merged = { ...fields, ...overrides };
  const presetId = merged.preset;
  let presetFields: PresetFields = {};

  if (presetId !== undefined && presetId !== '') {
    const preset = resolvePreset(presetId);
    if (!preset) {
      throw new AppError('UNKNOWN_PRESET', `Unknown preset "${presetId}"`, 400);
    }
    presetFields = preset.fields;
  }

  // Explicit fields always win over the preset defaults.
  const parsed = convertFieldsSchema.safeParse({ ...presetFields, ...merged });
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', 'Invalid conversion options', 400, parsed.error.issues);
  }

  return parsed.data;
}

export function parseOptionOverrides(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('VALIDATION_ERROR', 'Each file option entry must be an object', 400);
  }

  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      result[key] = entry;
    } else if (typeof entry === 'number' || typeof entry === 'boolean') {
      result[key] = String(entry);
    } else if (
      key === 'sizes' &&
      Array.isArray(entry) &&
      entry.every((size) => typeof size === 'number')
    ) {
      result[key] = entry.join(',');
    } else {
      throw new AppError(
        'VALIDATION_ERROR',
        `File option "${key}" must be a string, number or boolean`,
        400,
      );
    }
  }
  return result;
}
