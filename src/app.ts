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
import { registerErrorHandler } from './api/errors.js';
import {
  CONVERT_BINARY_RESPONSE,
  CONVERT_MULTIPART_BODY,
  convertRoutes,
} from './api/routes/convert.js';
import { formatsRoutes } from './api/routes/formats.js';
import { healthRoutes } from './api/routes/health.js';
import type { AppConfig } from './config/env.js';
import { ConversionQueue } from './jobs/conversion-queue.js';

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
    bodyLimit: config.limits.maxFileSizeBytes + 1_000_000,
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
      files: 1,
      fields: 24,
      parts: 32,
      fieldSize: 8 * 1024,
    },
    throwFileSizeLimit: true,
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'openpic API',
        description:
          'Self-hosted image conversion service. Phase 1 supports synchronous single-image conversion.',
        version: config.appVersion,
      },
      tags: [
        { name: 'system', description: 'Health and build information' },
        { name: 'formats', description: 'Supported input and output formats' },
        { name: 'conversion', description: 'Image conversion' },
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

  const conversionQueue = new ConversionQueue(config.limits.conversionConcurrency);
  await app.register(formatsRoutes, { prefix: '/api/v1', config });
  await app.register(convertRoutes, { prefix: '/api/v1', config, queue: conversionQueue });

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
