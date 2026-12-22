import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { getRequestApiKey } from '../api/api-key-auth.js';
import type { AnalyticsContext, AnalyticsRepository } from './analytics-repository.js';
import type { GeoIpService } from './geo.js';
import { hashVisitor, normalizePath, normalizeReferrer, parseUserAgent } from './visitor.js';

export interface ConversionEventData {
  readonly inputFormat: string;
  readonly outputFormat: string;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly source: 'single' | 'batch';
  readonly backgroundModel?: string;
}

export interface ErrorEventData {
  readonly code: string;
  readonly statusCode: number;
  readonly path: string;
  readonly source?: 'single' | 'batch' | 'api';
}

export class AnalyticsService {
  constructor(
    private readonly repository: AnalyticsRepository,
    private readonly salt: string,
    private readonly geo: GeoIpService,
    private readonly logger?: FastifyBaseLogger,
  ) {}

  contextFromRequest(
    request: FastifyRequest,
    options: { readonly allowApiClients?: boolean } = {},
  ): AnalyticsContext | undefined {
    const userAgent = request.headers['user-agent'] ?? '';
    const parsed = parseUserAgent(userAgent);
    const apiKey = getRequestApiKey(request);

    if (parsed.bot && !options.allowApiClients && !apiKey) return undefined;

    return {
      visitorHash: hashVisitor(request.ip, userAgent, this.salt),
      country: this.geo.countryFor(request.ip, request.headers),
      referrer: normalizeReferrer(request.headers.referer),
      browser: parsed.bot ? 'API' : parsed.browser,
      os: parsed.bot ? 'Server' : parsed.os,
      device: parsed.bot ? 'API' : parsed.device,
      ...(apiKey ? { apiKeyId: apiKey.id } : {}),
    };
  }

  recordPageView(request: FastifyRequest, path: string): void {
    const context = this.contextFromRequest(request);
    if (!context) return;

    this.record({ ...context, type: 'page_view', path: normalizePath(path) });
  }

  recordConversion(context: AnalyticsContext | undefined, data: ConversionEventData): void {
    if (!context) return;

    this.record({
      ...context,
      type: 'conversion',
      inputFormat: data.inputFormat,
      outputFormat: data.outputFormat,
      inputBytes: data.inputBytes,
      outputBytes: data.outputBytes,
      outputWidth: data.width,
      outputHeight: data.height,
      durationMs: data.durationMs,
      source: data.source,
    });

    if (data.backgroundModel) {
      this.record({
        ...context,
        type: 'background_removal',
        inputFormat: data.inputFormat,
        outputFormat: data.outputFormat,
        inputBytes: data.inputBytes,
        outputBytes: data.outputBytes,
        outputWidth: data.width,
        outputHeight: data.height,
        durationMs: data.durationMs,
        backgroundModel: data.backgroundModel,
        source: data.source,
      });
    }
  }

  recordError(context: AnalyticsContext | undefined, data: ErrorEventData): void {
    if (!context) return;

    this.record({
      ...context,
      type: 'error',
      path: normalizePath(data.path),
      errorCode: data.code,
      source: data.source ?? 'api',
    });
  }

  saveBatchContext(batchId: string, request: FastifyRequest): void {
    const context = this.contextFromRequest(request);
    if (!context) return;
    this.saveContext(batchId, context);
  }

  saveContext(batchId: string, context: AnalyticsContext): void {
    try {
      this.repository.saveBatchContext(batchId, context);
    } catch (error) {
      this.logger?.warn({ err: error }, 'batch analytics context could not be recorded');
    }
  }

  getBatchContext(batchId: string): AnalyticsContext | undefined {
    try {
      return this.repository.getBatchContext(batchId);
    } catch (error) {
      this.logger?.warn({ err: error }, 'batch analytics context could not be read');
      return undefined;
    }
  }

  cleanup(retentionDays: number, now = Date.now()): number {
    const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
    return this.repository.deleteOlderThan(cutoff);
  }

  private record(input: Parameters<AnalyticsRepository['record']>[0]): void {
    try {
      this.repository.record(input);
    } catch (error) {
      this.logger?.warn({ err: error }, 'analytics event could not be recorded');
    }
  }
}
