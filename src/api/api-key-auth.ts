import type { FastifyRequest } from 'fastify';
import type { AdminAuth } from '../admin/auth.js';
import { AppError } from '../core/errors.js';
import type { ApiKeyRecord, ApiKeyRepository } from '../db/api-key-repository.js';
import type { SettingsRepository } from '../db/settings-repository.js';

const REQUEST_KEYS = new WeakMap<FastifyRequest, ApiKeyRecord>();

export function extractApiKey(request: FastifyRequest): string | undefined {
  const headerKey = request.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim().length > 0) {
    return headerKey.trim();
  }
  if (Array.isArray(headerKey) && headerKey[0]?.trim()) {
    return headerKey[0].trim();
  }

  const authorization = request.headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]?.trim()) return match[1].trim();
  }

  return undefined;
}

export function getRequestApiKey(request: FastifyRequest): ApiKeyRecord | undefined {
  return REQUEST_KEYS.get(request);
}

export class ApiKeyGuard {
  constructor(
    private readonly keys: ApiKeyRepository,
    private readonly settings: SettingsRepository,
    private readonly adminAuth: AdminAuth,
  ) {}

  authenticate = async (request: FastifyRequest): Promise<void> => {
    const provided = extractApiKey(request);

    if (provided !== undefined) {
      const record = this.keys.verify(provided);
      if (!record) {
        throw new AppError('INVALID_API_KEY', 'The provided API key is invalid or revoked', 401);
      }
      REQUEST_KEYS.set(request, record);
      this.keys.recordUsage(record.id);
      return;
    }

    if (this.settings.getRequireApiKey(false)) {
      if (this.adminAuth.authenticate(request)) return;
      throw new AppError(
        'API_KEY_REQUIRED',
        'An API key is required. Provide it in the X-API-Key or Authorization: Bearer header.',
        401,
      );
    }
  };
}
