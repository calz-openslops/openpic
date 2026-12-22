import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { AdminAuth } from './admin/auth.js';
import { ReportsService } from './admin/reports-service.js';
import { AnalyticsRepository } from './analytics/analytics-repository.js';
import { AnalyticsService } from './analytics/analytics-service.js';
import { GeoIpService } from './analytics/geo.js';
import {
  BATCH_MULTIPART_BODY,
  CONVERT_BINARY_RESPONSE,
  CONVERT_MULTIPART_BODY,
  ZIP_RESPONSE,
} from './api/docs.js';
import { registerErrorHandler } from './api/errors.js';
import { ApiKeyGuard } from './api/api-key-auth.js';
import { adminRoutes } from './api/routes/admin.js';
import { batchRoutes } from './api/routes/batches.js';
import { convertRoutes } from './api/routes/convert.js';
import { formatsRoutes } from './api/routes/formats.js';
import { healthRoutes } from './api/routes/health.js';
import { presetsRoutes } from './api/routes/presets.js';
import { reportsRoutes } from './api/routes/reports.js';
import type { AppConfig } from './config/env.js';
import { isAppError } from './core/errors.js';
import { ApiKeyRepository } from './db/api-key-repository.js';
import { BatchRepository } from './db/batch-repository.js';
import { openDatabase } from './db/database.js';
import { SettingsRepository } from './db/settings-repository.js';
import { HttpBackgroundRemover } from './jobs/background-remover.js';
import { BatchService } from './jobs/batch-service.js';
import { ConversionQueue } from './jobs/conversion-queue.js';
import { RetentionService } from './jobs/retention-service.js';
import { LocalDiskDriver } from './storage/local-disk.js';

export async function buildApp(config: AppConfig): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: [
        'req.headers.authorization',
        'req.headers["x-api-key"]',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
      ...(config.nodeEnv === 'development'
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'SYS:standard',
                ignore: 'pid,hostname',
              },
            },
          }
        : {}),
    },
    trustProxy: config.trustProxy,
    bodyLimit: config.limits.maxFileSizeBytes * config.limits.maxFilesPerBatch + 1_000_000,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  await app.register(multipart, {
    limits: {
      fileSize: config.limits.maxFileSizeBytes,
      files: config.limits.maxFilesPerBatch,
      fields: 32,
      parts: config.limits.maxFilesPerBatch + 40,
      fieldSize: 64 * 1024,
    },
    throwFileSizeLimit: true,
  });

  await app.register(cookie);

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'openpic API',
        description:
          'Self-hosted image conversion, compression, batch processing and background removal API.',
        version: config.appVersion,
      },
      tags: [
        { name: 'system', description: 'Health and build information' },
        { name: 'formats', description: 'Supported input and output formats' },
        { name: 'presets', description: 'Built-in conversion presets' },
        { name: 'conversion', description: 'Single-image conversion' },
        { name: 'batches', description: 'Asynchronous batch conversion and ZIP downloads' },
        { name: 'files', description: 'Single batch result downloads' },
        { name: 'admin', description: 'Admin login and reports' },
      ],
      components: {
        securitySchemes: {
          apiKey: {
            type: 'apiKey',
            in: 'header',
            name: 'X-API-Key',
          },
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
          },
        },
      },
    },
    transform: (data) => {
      const transformed = jsonSchemaTransform(data);
      if (data.url === '/api/v1/convert') {
        transformed.schema.body = CONVERT_MULTIPART_BODY;
        transformed.schema.consumes = ['multipart/form-data'];
        transformed.schema.response = {
          ...(transformed.schema.response ?? {}),
          200: CONVERT_BINARY_RESPONSE,
        };
      }
      if (data.url === '/api/v1/batches') {
        transformed.schema.body = BATCH_MULTIPART_BODY;
        transformed.schema.consumes = ['multipart/form-data'];
      }
      if (data.url === '/api/v1/batches/:id/download') {
        transformed.schema.response = {
          ...(transformed.schema.response ?? {}),
          200: ZIP_RESPONSE,
        };
      }
      if (data.url === '/api/v1/files/:id') {
        transformed.schema.response = {
          ...(transformed.schema.response ?? {}),
          200: CONVERT_BINARY_RESPONSE,
        };
      }
      return transformed;
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/api/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });

  registerErrorHandler(app, config);

  await app.register(healthRoutes);
  await app.register(healthRoutes, { prefix: '/api/v1' });

  const storage = new LocalDiskDriver(config.dataDir);
  await storage.ensure();

  const database = openDatabase(config.databasePath);
  const repository = new BatchRepository(database);
  const settingsRepository = new SettingsRepository(database);
  const apiKeyRepository = new ApiKeyRepository(database);
  const analyticsRepository = new AnalyticsRepository(database);
  const initialRetentionHours = settingsRepository.getRetentionHours(config.retentionHours);
  const geo = await GeoIpService.create(config.geoipDbPath, app.log);
  const analytics = new AnalyticsService(analyticsRepository, config.hashSaltSecret, geo, app.log);
  const adminAuth = new AdminAuth(
    config.admin.user,
    config.admin.password,
    config.admin.sessionSecret,
    app.log,
  );
  const apiKeyGuard = new ApiKeyGuard(apiKeyRepository, settingsRepository, adminAuth);
  const reportsService = new ReportsService(analyticsRepository, config.dataDir);
  const conversionQueue = new ConversionQueue(config.limits.conversionConcurrency);
  const backgroundQueue = new ConversionQueue(config.bgConcurrency, {
    code: 'BACKGROUND_TIMEOUT',
    message: 'Background removal timed out',
    statusCode: 504,
  });
  const backgroundRemover = new HttpBackgroundRemover(config.bgRemoverUrl, backgroundQueue);
  const batchService = new BatchService(
    repository,
    storage,
    conversionQueue,
    config,
    app.log,
    backgroundRemover,
    analytics,
    initialRetentionHours,
  );
  const retention = new RetentionService(
    repository,
    storage,
    config.cleanupIntervalMinutes,
    app.log,
    analyticsRepository,
    config.analyticsRetentionDays,
  );

  await retention.cleanupExpired();
  await batchService.recover();
  retention.start();

  app.addHook('onRequest', async (request) => {
    if (request.method !== 'GET') return;
    const path = request.url.split('?')[0] ?? '/';
    if (
      path === '/health' ||
      path === '/favicon.ico' ||
      path === '/favicon.png' ||
      path === '/admin' ||
      path.startsWith('/admin/') ||
      path.startsWith('/api/') ||
      path.startsWith('/assets/')
    ) {
      return;
    }
    const accept = request.headers.accept ?? '';
    if (!accept.includes('text/html')) return;
    analytics.recordPageView(request, path);
  });

  app.addHook('onError', async (request, reply, error) => {
    const path = request.url.split('?')[0] ?? '';
    const isSingle = path === '/api/v1/convert';
    const isBatchCreate = path === '/api/v1/batches' && request.method === 'POST';
    if (!isSingle && !isBatchCreate) return;
    const context = analytics.contextFromRequest(request, { allowApiClients: true });
    if (!context) return;
    const appError = isAppError(error) ? error : undefined;
    analytics.recordError(context, {
      code: appError?.code ?? 'INTERNAL_ERROR',
      statusCode: appError?.statusCode ?? reply.statusCode ?? 500,
      path,
      source: isSingle ? 'single' : 'api',
    });
  });

  app.addHook('onClose', async () => {
    retention.stop();
    await Promise.all([conversionQueue.drain(), backgroundQueue.drain()]);
    database.close();
  });

  await app.register(formatsRoutes, { prefix: '/api/v1', config });
  await app.register(presetsRoutes, { prefix: '/api/v1' });
  await app.register(convertRoutes, {
    prefix: '/api/v1',
    config,
    queue: conversionQueue,
    backgroundRemover,
    analytics,
    apiKeyGuard,
  });
  await app.register(batchRoutes, {
    prefix: '/api/v1',
    config,
    batchService,
    storage,
    logger: app.log,
    analytics,
    apiKeyGuard,
  });
  await app.register(adminRoutes, {
    prefix: '/api/v1',
    adminAuth,
    settings: settingsRepository,
    apiKeys: apiKeyRepository,
    batchService,
    retention,
    defaultRetentionHours: config.retentionHours,
  });
  await app.register(reportsRoutes, {
    prefix: '/api/v1',
    reports: reportsService,
    adminAuth,
  });

  const publicDir = resolve(process.cwd(), 'public');
  const indexHtml = resolve(publicDir, 'index.html');
  const hasWebBuild = existsSync(indexHtml);

  if (hasWebBuild) {
    await app.register(fastifyStatic, {
      root: publicDir,
      prefix: '/',
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const isApiRequest = request.url === '/api' || request.url.startsWith('/api/');
    if (hasWebBuild && request.method === 'GET' && !isApiRequest) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
  });

  return app;
}
