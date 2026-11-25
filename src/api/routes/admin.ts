import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { AdminAuth } from '../../admin/auth.js';
import { errorResponseSchema } from '../schemas.js';

const loginBodySchema = z.object({
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
});

export interface AdminRoutesOptions {
  readonly adminAuth: AdminAuth;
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
};
