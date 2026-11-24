import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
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
import {
  BATCH_MULTIPART_BODY,
  CONVERT_BINARY_RESPONSE,
  CONVERT_MULTIPART_BODY,
  ZIP_RESPONSE,
} from './api/docs.js';
import { registerErrorHandler } from './api/errors.js';
import { batchRoutes } from './api/routes/batches.js';
import { convertRoutes } from './api/routes/convert.js';
import { formatsRoutes } from './api/routes/formats.js';
import { healthRoutes } from './api/routes/health.js';
import { presetsRoutes } from './api/routes/presets.js';
import type { AppConfig } from './config/env.js';
import { BatchRepository } from './db/batch-repository.js';
import { openDatabase } from './db/database.js';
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

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'openpic API',
        description:
          'Self-hosted image conversion service. Phase 4 adds background removal, pipelines and presets.',
        version: config.appVersion,
      },
      tags: [
        { name: 'system', description: 'Health and build information' },
        { name: 'formats', description: 'Supported input and output formats' },
        { name: 'presets', description: 'Built-in conversion presets' },
        { name: 'conversion', description: 'Single-image conversion' },
        { name: 'batches', description: 'Asynchronous batch conversion and ZIP downloads' },
        { name: 'files', description: 'Single batch result downloads' },
      ],
      components: {
        securitySchemes: {
          apiKey: {
            type: 'apiKey',
            in: 'header',
            name: 'X-API-Key',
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
  );
  const retention = new RetentionService(
    repository,
    storage,
    config.cleanupIntervalMinutes,
    app.log,
  );

  await retention.cleanupExpired();
  await batchService.recover();
  retention.start();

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
  });
  await app.register(batchRoutes, {
    prefix: '/api/v1',
    config,
    batchService,
    storage,
    logger: app.log,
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
