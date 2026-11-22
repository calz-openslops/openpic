import type { FastifyError, FastifyInstance } from 'fastify';
import type { AppConfig } from '../config/env.js';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

function codeForStatus(statusCode: number): string {
  switch (statusCode) {
    case 400:
      return 'VALIDATION_ERROR';
    case 404:
      return 'NOT_FOUND';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 415:
      return 'UNSUPPORTED_MEDIA_TYPE';
    case 429:
      return 'RATE_LIMITED';
    default:
      return statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR';
  }
}

export function registerErrorHandler(app: FastifyInstance, config: AppConfig): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode = error.statusCode ?? 500;
    const isServerError = statusCode >= 500;

    if (isServerError) {
      request.log.error({ err: error }, 'request failed');
    }

    const body: ApiErrorBody = {
      error: {
        code: codeForStatus(statusCode),
        message: isServerError && config.isProduction ? 'Internal server error' : error.message,
      },
    };

    if (error.validation) {
      body.error.details = error.validation;
    }

    return reply.code(statusCode).send(body);
  });
}
