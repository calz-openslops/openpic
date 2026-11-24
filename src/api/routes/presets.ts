import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { PRESETS } from '../../core/presets.js';

const presetsResponseSchema = z.object({
  presets: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      description: z.string(),
      fields: z.record(z.string(), z.unknown()),
    }),
  ),
});

export const presetsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/presets',
    {
      schema: {
        tags: ['presets'],
        summary: 'List built-in conversion presets',
        response: {
          200: presetsResponseSchema,
        },
      },
    },
    async () => ({
      presets: PRESETS.map((preset) => ({
        id: preset.id,
        label: preset.label,
        description: preset.description,
        fields: { ...preset.fields },
      })),
    }),
  );
};
