import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { AdminAuth } from '../../admin/auth.js';
import {
  REPORT_RANGES,
  type ReportFilters,
  type ReportsService,
} from '../../admin/reports-service.js';
import { errorResponseSchema } from '../schemas.js';

const filtersSchema = z.object({
  range: z.enum(REPORT_RANGES).default('7d'),
  from: z.string().optional(),
  to: z.string().optional(),
});

export interface ReportsRoutesOptions {
  readonly reports: ReportsService;
  readonly adminAuth: AdminAuth;
}

export const reportsRoutes: FastifyPluginAsyncZod<ReportsRoutesOptions> = async (app, options) => {
  app.get(
    '/reports',
    {
      schema: {
        tags: ['admin'],
        summary: 'Admin dashboard aggregates',
        querystring: filtersSchema,
        response: {
          200: z.unknown(),
          400: errorResponseSchema,
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async (request) => options.reports.dashboard(request.query as ReportFilters),
  );

  app.get(
    '/reports/export.csv',
    {
      schema: {
        tags: ['admin'],
        summary: 'Export the daily report as CSV',
        querystring: filtersSchema,
        response: {
          200: z.string(),
          400: errorResponseSchema,
          401: errorResponseSchema,
        },
      },
      preHandler: [options.adminAuth.requireAdmin],
    },
    async (request, reply) => {
      const csv = await options.reports.exportCsv(request.query as ReportFilters);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="openpic-report.csv"')
        .header('Cache-Control', 'no-store')
        .send(csv);
    },
  );
};
