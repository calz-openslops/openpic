import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { AppConfig } from '../../config/env.js';
import {
  BACKGROUND_MODEL_INFO,
  BACKGROUND_MODELS,
  BACKGROUND_MODES,
} from '../../core/background.js';
import { listInputFormats, listOutputFormats, type FormatSpec } from '../../core/formats.js';

const publicFormatSchema = z.object({
  id: z.string(),
  label: z.string(),
  mime: z.string(),
  extensions: z.array(z.string()),
  extension: z.string(),
  engine: z.enum(['sharp', 'imagemagick', 'raw']),
  canRead: z.boolean(),
  canWrite: z.boolean(),
  supportsQuality: z.boolean(),
  supportsLossless: z.boolean(),
  supportsAlpha: z.boolean(),
  supportsMultiSize: z.boolean(),
  iconSizes: z.array(z.number().int().positive()).optional(),
  defaultSizes: z.array(z.number().int().positive()).optional(),
  notes: z.string().optional(),
});

const formatsResponseSchema = z.object({
  input: z.array(publicFormatSchema),
  output: z.array(publicFormatSchema),
  background: z.object({
    defaultModel: z.enum([...BACKGROUND_MODELS]),
    concurrency: z.number().int().positive(),
    modes: z.array(z.enum([...BACKGROUND_MODES])),
    models: z.array(
      z.object({
        id: z.enum([...BACKGROUND_MODELS]),
        label: z.string(),
        description: z.string(),
        quality: z.enum(['fast', 'balanced', 'high']),
      }),
    ),
  }),
  limits: z.object({
    maxFileSizeBytes: z.number().int().positive(),
    maxPixels: z.number().int().positive(),
    maxFilesPerBatch: z.number().int().positive(),
    conversionTimeoutSeconds: z.number().int().positive(),
    conversionConcurrency: z.number().int().positive(),
  }),
});

export interface FormatsRoutesOptions {
  readonly config: AppConfig;
}

function present(format: FormatSpec): z.infer<typeof publicFormatSchema> {
  return {
    id: format.id,
    label: format.label,
    mime: format.mime,
    extensions: [...format.extensions],
    extension: format.extension,
    engine: format.engine,
    canRead: format.canRead,
    canWrite: format.canWrite,
    supportsQuality: format.supportsQuality,
    supportsLossless: format.supportsLossless,
    supportsAlpha: format.supportsAlpha,
    supportsMultiSize: format.supportsMultiSize,
    ...(format.iconSizes === undefined ? {} : { iconSizes: [...format.iconSizes] }),
    ...(format.defaultSizes === undefined ? {} : { defaultSizes: [...format.defaultSizes] }),
    ...(format.notes === undefined ? {} : { notes: format.notes }),
  };
}

export const formatsRoutes: FastifyPluginAsyncZod<FormatsRoutesOptions> = async (app, options) => {
  app.get(
    '/formats',
    {
      schema: {
        tags: ['formats'],
        summary: 'List supported input and output formats',
        response: {
          200: formatsResponseSchema,
        },
      },
    },
    async () => ({
      input: listInputFormats().map(present),
      output: listOutputFormats().map(present),
      background: {
        defaultModel: options.config.bgDefaultModel,
        concurrency: options.config.bgConcurrency,
        modes: [...BACKGROUND_MODES],
        models: BACKGROUND_MODEL_INFO.map((model) => ({ ...model })),
      },
      limits: {
        maxFileSizeBytes: options.config.limits.maxFileSizeBytes,
        maxPixels: options.config.limits.maxPixels,
        maxFilesPerBatch: options.config.limits.maxFilesPerBatch,
        conversionTimeoutSeconds: options.config.limits.conversionTimeoutSeconds,
        conversionConcurrency: options.config.limits.conversionConcurrency,
      },
    }),
  );
};
