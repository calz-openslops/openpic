import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { AdminAuth } from '../../admin/auth.js';
import { AppError } from '../../core/errors.js';
import type { ApiKeyRecord, ApiKeyRepository } from '../../db/api-key-repository.js';
import {
  MAX_RETENTION_HOURS,
  MIN_RETENTION_HOURS,
  type SettingsRepository,
} from '../../db/settings-repository.js';
import type { BatchService } from '../../jobs/batch-service.js';
import type { RetentionService } from '../../jobs/retention-service.js';
import { errorResponseSchema } from '../schemas.js';

const loginBodySchema = z.object({
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
});

const settingsResponseSchema = z.object({
  retentionHours: z.number().int().min(MIN_RETENTION_HOURS).max(MAX_RETENTION_HOURS),
  defaultRetentionHours: z.number().int().min(1),
  minRetentionHours: z.number().int().min(1),
  maxRetentionHours: z.number().int().min(1),
  requireApiKey: z.boolean(),
});

const updateSettingsBodySchema = z
  .object({
    retentionHours: z.number().int().min(MIN_RETENTION_HOURS).max(MAX_RETENTION_HOURS).optional(),
    requireApiKey: z.boolean().optional(),
  })
  .refine(
    (value) => value.retentionHours !== undefined || value.requireApiKey !== undefined,
    'Provide retentionHours or requireApiKey',
  );

const updateSettingsResponseSchema = settingsResponseSchema.extend({
  expiredBatchesCleaned: z.number().int().nonnegative(),
});

const purgeResponseSchema = z.object({
  purgedBatches: z.number().int().nonnegative(),
  purgedFiles: z.number().int().nonnegative(),
  freedBytes: z.number().int().nonnegative(),
});

const apiKeyViewSchema = z.object({
  id: z.string(),
  label: z.string(),
  keyPrefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  requestCount: z.number().int().nonnegative(),
});

const createApiKeyBodySchema = z.object({
  label: z.string().trim().min(1, 'A key label is required').max(80),
});

const keyIdParamsSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{16}$/),
});

function presentKey(record: ApiKeyRecord): z.infer<typeof apiKeyViewSchema> {
  return {
    id: record.id,
    label: record.label,
    keyPrefix: record.keyPrefix,
    createdAt: new Date(record.createdAt).toISOString(),
    lastUsedAt: record.lastUsedAt === null ? null : new Date(record.lastUsedAt).toISOString(),
    revokedAt: record.revokedAt === null ? null : new Date(record.revokedAt).toISOString(),
    requestCount: record.requestCount,
  };
}

export interface AdminRoutesOptions {
  readonly adminAuth: AdminAuth;
  readonly settings: SettingsRepository;
  readonly apiKeys: ApiKeyRepository;
  readonly batchService: BatchService;
  readonly retention: RetentionService;
  readonly defaultRetentionHours: number;
}

export const adminRoutes: FastifyPluginAsyncZod<AdminRoutesOptions> = async (app, options) => {
  app.post(
    '/admin/login',
    {
      schema: {
        tags: ['admin'],
        summary: 'Sign in to the admin console',
        body: loginBodySchema,
        response: {
          200: z.object({ ok: z.boolean() }),
          400: errorResponseSchema,
          401: errorResponseSchema,
          429: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const { username, password } = request.body as z.infer<typeof loginBodySchema>;
      options.adminAuth.login(request, reply, username, password);
      return { ok: true };
    },
  );

  app.post(
    '/admin/logout',
    {
      schema: {
        tags: ['admin'],
        summary: 'Sign out of the admin console',
        response: { 200: z.object({ ok: z.boolean() }) },
      },
    },
    async (_request, reply) => {
      options.adminAuth.logout(reply);
      return { ok: true };
    },
  );

  app.get(
    '/admin/session',
    {
      schema: {
        tags: ['admin'],
        summary: 'Check the current admin session',
        response: { 200: z.object({ authenticated: z.boolean() }) },
      },
    },
    async (request) => ({
      authenticated: options.adminAuth.authenticate(request) !== undefined,
    }),
  );

  app.get(
    '/admin/settings',
    {
      schema: {
        tags: ['admin'],
        summary: 'Get runtime admin settings',
        response: {
          200: settingsResponseSchema,
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async () => ({
      retentionHours: options.settings.getRetentionHours(options.defaultRetentionHours),
      defaultRetentionHours: options.defaultRetentionHours,
      minRetentionHours: MIN_RETENTION_HOURS,
      maxRetentionHours: MAX_RETENTION_HOURS,
      requireApiKey: options.settings.getRequireApiKey(false),
    }),
  );

  app.patch(
    '/admin/settings',
    {
      schema: {
        tags: ['admin'],
        summary: 'Update runtime admin settings',
        body: updateSettingsBodySchema,
        response: {
          200: updateSettingsResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async (request) => {
      const body = request.body as z.infer<typeof updateSettingsBodySchema>;
      let expiredBatchesCleaned = 0;

      if (body.retentionHours !== undefined) {
        const saved = options.settings.setRetentionHours(body.retentionHours);
        options.batchService.setRetentionHours(saved);
        expiredBatchesCleaned = await options.retention.updateRetentionHours(saved);
      }

      if (body.requireApiKey !== undefined) {
        options.settings.setRequireApiKey(body.requireApiKey);
      }

      return {
        retentionHours: options.settings.getRetentionHours(options.defaultRetentionHours),
        defaultRetentionHours: options.defaultRetentionHours,
        minRetentionHours: MIN_RETENTION_HOURS,
        maxRetentionHours: MAX_RETENTION_HOURS,
        requireApiKey: options.settings.getRequireApiKey(false),
        expiredBatchesCleaned,
      };
    },
  );

  app.post(
    '/admin/purge',
    {
      schema: {
        tags: ['admin'],
        summary: 'Purge all stored batch uploads and converted images immediately',
        response: {
          200: purgeResponseSchema,
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async () => options.retention.purgeAll(),
  );

  app.get(
    '/admin/api-keys',
    {
      schema: {
        tags: ['admin'],
        summary: 'List API keys',
        response: {
          200: z.object({ keys: z.array(apiKeyViewSchema) }),
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async () => ({
      keys: options.apiKeys.list().map(presentKey),
    }),
  );

  app.post(
    '/admin/api-keys',
    {
      schema: {
        tags: ['admin'],
        summary: 'Create a new API key (secret is shown once)',
        body: createApiKeyBodySchema,
        response: {
          201: z.object({ key: apiKeyViewSchema, secret: z.string() }),
          400: errorResponseSchema,
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async (request, reply) => {
      const { label } = request.body as z.infer<typeof createApiKeyBodySchema>;
      const created = options.apiKeys.create(label);
      return reply.code(201).send({
        key: presentKey(created.record),
        secret: created.secret,
      });
    },
  );

  app.delete(
    '/admin/api-keys/:id',
    {
      schema: {
        tags: ['admin'],
        summary: 'Revoke an API key',
        params: keyIdParamsSchema,
        response: {
          200: z.object({ ok: z.boolean() }),
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async (request) => {
      const { id } = request.params as z.infer<typeof keyIdParamsSchema>;
      if (!options.apiKeys.revoke(id)) {
        throw new AppError('NOT_FOUND', 'API key not found or already revoked', 404);
      }
      return { ok: true };
    },
  );
};
