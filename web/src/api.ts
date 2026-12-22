export interface ApiFormat {
  readonly id: string;
  readonly label: string;
  readonly mime: string;
  readonly extensions: readonly string[];
  readonly extension: string;
  readonly engine: 'sharp' | 'imagemagick' | 'raw';
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly supportsQuality: boolean;
  readonly supportsLossless: boolean;
  readonly supportsAlpha: boolean;
  readonly supportsMultiSize: boolean;
  readonly iconSizes?: readonly number[];
  readonly defaultSizes?: readonly number[];
  readonly notes?: string;
}

export interface BackgroundModelInfo {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly quality: 'fast' | 'balanced' | 'high';
}

export interface FormatsResponse {
  readonly input: readonly ApiFormat[];
  readonly output: readonly ApiFormat[];
  readonly background: {
    readonly defaultModel: string;
    readonly concurrency: number;
    readonly modes: readonly string[];
    readonly models: readonly BackgroundModelInfo[];
  };
  readonly limits: {
    readonly maxFileSizeBytes: number;
    readonly maxPixels: number;
    readonly maxFilesPerBatch: number;
    readonly conversionTimeoutSeconds: number;
    readonly conversionConcurrency: number;
  };
}

export interface Preset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly fields: Record<string, unknown>;
}

export interface PresetsResponse {
  readonly presets: readonly Preset[];
}

export type ReportRange = 'today' | '7d' | '30d' | 'all' | 'custom';

export interface ReportFilters {
  readonly range: ReportRange;
  readonly from?: string;
  readonly to?: string;
}

export interface ReportDashboard {
  readonly range: {
    readonly key: ReportRange;
    readonly from: string;
    readonly to: string;
    readonly label: string;
  };
  readonly totals: {
    readonly conversions: number;
    readonly batches: number;
    readonly uniqueVisitors: number;
    readonly pageViews: number;
    readonly bytesIn: number;
    readonly bytesOut: number;
    readonly bytesSaved: number;
    readonly backgroundRemovals: number;
    readonly errors: number;
    readonly avgDurationMs: number;
    readonly errorRate: number;
  };
  readonly series: ReadonlyArray<{
    readonly day: string;
    readonly conversions: number;
    readonly visitors: number;
    readonly pageViews: number;
    readonly errors: number;
  }>;
  readonly topFormatPairs: ReadonlyArray<{
    readonly inputFormat: string;
    readonly outputFormat: string;
    readonly count: number;
  }>;
  readonly topOutputFormats: ReadonlyArray<{ readonly format: string; readonly count: number }>;
  readonly countries: ReadonlyArray<{ readonly country: string; readonly visitors: number }>;
  readonly referrers: ReadonlyArray<{ readonly referrer: string; readonly views: number }>;
  readonly devices: ReadonlyArray<{
    readonly device: string;
    readonly browser: string;
    readonly visitors: number;
  }>;
  readonly backgroundModels: ReadonlyArray<{ readonly model: string; readonly count: number }>;
  readonly errorTypes: ReadonlyArray<{ readonly code: string; readonly count: number }>;
  readonly storage: {
    readonly usedBytes: number;
    readonly pendingExpiryFiles: number;
    readonly pendingExpiryBytes: number;
  };
  readonly apiKeys: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly requests: number;
  }>;
}

function reportQuery(filters: ReportFilters): string {
  const params = new URLSearchParams({ range: filters.range });
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return params.toString();
}

export async function fetchAdminSession(signal?: AbortSignal): Promise<boolean> {
  const response = await fetch('/api/v1/admin/session', { signal });
  if (!response.ok) return false;
  const body = (await response.json()) as { authenticated?: boolean };
  return body.authenticated === true;
}

export async function loginAdmin(username: string, password: string): Promise<void> {
  const response = await fetch('/api/v1/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!response.ok) throw await readError(response);
}

export async function logoutAdmin(): Promise<void> {
  const response = await fetch('/api/v1/admin/logout', { method: 'POST' });
  if (!response.ok) throw await readError(response);
}

export async function fetchReport(
  filters: ReportFilters,
  signal?: AbortSignal,
): Promise<ReportDashboard> {
  const response = await fetch(`/api/v1/reports?${reportQuery(filters)}`, { signal });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as ReportDashboard;
}

export interface AdminSettings {
  readonly retentionHours: number;
  readonly defaultRetentionHours: number;
  readonly minRetentionHours: number;
  readonly maxRetentionHours: number;
  readonly requireApiKey: boolean;
}

export interface UpdateAdminSettingsResult extends AdminSettings {
  readonly expiredBatchesCleaned: number;
}

export interface AdminApiKey {
  readonly id: string;
  readonly label: string;
  readonly keyPrefix: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly requestCount: number;
}

export interface CreatedAdminApiKey {
  readonly key: AdminApiKey;
  readonly secret: string;
}

export interface PurgeResult {
  readonly purgedBatches: number;
  readonly purgedFiles: number;
  readonly freedBytes: number;
}

export async function fetchAdminSettings(signal?: AbortSignal): Promise<AdminSettings> {
  const response = await fetch('/api/v1/admin/settings', { signal });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as AdminSettings;
}

export async function updateAdminSettings(patch: {
  readonly retentionHours?: number;
  readonly requireApiKey?: boolean;
}): Promise<UpdateAdminSettingsResult> {
  const response = await fetch('/api/v1/admin/settings', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as UpdateAdminSettingsResult;
}

export async function fetchAdminApiKeys(signal?: AbortSignal): Promise<AdminApiKey[]> {
  const response = await fetch('/api/v1/admin/api-keys', { signal });
  if (!response.ok) throw await readError(response);
  const body = (await response.json()) as { keys: AdminApiKey[] };
  return body.keys;
}

export async function createAdminApiKey(label: string): Promise<CreatedAdminApiKey> {
  const response = await fetch('/api/v1/admin/api-keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ label }),
  });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as CreatedAdminApiKey;
}

export async function revokeAdminApiKey(id: string): Promise<void> {
  const response = await fetch(`/api/v1/admin/api-keys/${id}`, { method: 'DELETE' });
  if (!response.ok) throw await readError(response);
}

export async function purgeStoredImages(): Promise<PurgeResult> {
  const response = await fetch('/api/v1/admin/purge', { method: 'POST' });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as PurgeResult;
}

export function reportCsvUrl(filters: ReportFilters): string {
  return `/api/v1/reports/export.csv?${reportQuery(filters)}`;
}

export interface ConvertFields {
  readonly format: string;
  readonly quality?: number;
  readonly lossless?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly percentage?: number;
  readonly longestEdge?: number;
  readonly fit?: string;
  readonly withoutEnlargement?: boolean;
  readonly background?: string;
  readonly autoOrient?: boolean;
  readonly keepMetadata?: boolean;
  readonly sizes?: string;
  readonly removeBackground?: boolean;
  readonly backgroundMode?: string;
  readonly backgroundModel?: string;
  readonly alphaMatting?: boolean;
  readonly preset?: string;
}

export interface ConversionResult {
  readonly blob: Blob;
  readonly filename: string;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly width: number;
  readonly height: number;
  readonly inputFormat: string;
  readonly outputFormat: string;
  readonly durationMs: number;
  readonly warnings: readonly string[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'REQUEST_FAILED') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface ErrorBody {
  error?: {
    code?: string;
    message?: string;
  };
}

async function readError(response: Response): Promise<ApiError> {
  let body: ErrorBody | undefined;
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    body = undefined;
  }

  return new ApiError(
    body?.error?.message ?? `Request failed with status ${response.status}`,
    response.status,
    body?.error?.code ?? 'REQUEST_FAILED',
  );
}

export async function fetchFormats(signal?: AbortSignal): Promise<FormatsResponse> {
  const response = await fetch('/api/v1/formats', { signal });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as FormatsResponse;
}

export async function fetchPresets(signal?: AbortSignal): Promise<PresetsResponse> {
  const response = await fetch('/api/v1/presets', { signal });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as PresetsResponse;
}

function numberHeader(response: Response, name: string): number {
  const raw = response.headers.get(name);
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function filenameFromDisposition(value: string | null): string | undefined {
  if (!value) return undefined;

  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      return encoded[1];
    }
  }

  return /filename="?([^";]+)"?/i.exec(value)?.[1];
}

export async function convertImage(
  file: File,
  fields: ConvertFields,
  signal?: AbortSignal,
): Promise<ConversionResult> {
  const form = new FormData();
  form.append('file', file, file.name);

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.append(key, String(value));
  }

  const response = await fetch('/api/v1/convert', {
    method: 'POST',
    body: form,
    signal,
  });

  if (!response.ok) throw await readError(response);

  const blob = await response.blob();
  const outputFormat = response.headers.get('x-openpic-output-format') ?? fields.format;
  const filename =
    filenameFromDisposition(response.headers.get('content-disposition')) ??
    `converted.${outputFormat}`;

  return {
    blob,
    filename,
    inputBytes: numberHeader(response, 'x-openpic-input-bytes') || file.size,
    outputBytes: numberHeader(response, 'x-openpic-output-bytes') || blob.size,
    width: numberHeader(response, 'x-openpic-output-width'),
    height: numberHeader(response, 'x-openpic-output-height'),
    inputFormat: response.headers.get('x-openpic-input-format') ?? '',
    outputFormat,
    durationMs: numberHeader(response, 'x-openpic-duration-ms'),
    warnings: (response.headers.get('x-openpic-warning') ?? '')
      .split(',')
      .map((warning) => warning.trim())
      .filter(Boolean),
  };
}

export type BatchStatus = 'queued' | 'processing' | 'completed' | 'partial' | 'failed' | 'expired';

export type BatchFileStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'expired';

export interface BatchFile {
  readonly id: string;
  readonly name: string;
  readonly status: BatchFileStatus;
  readonly inputFormat: string | null;
  readonly outputFormat: string | null;
  readonly inputBytes: number;
  readonly outputBytes: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly error: { readonly code: string; readonly message: string } | null;
  readonly downloadUrl: string | null;
  readonly createdAt: string;
  readonly completedAt: string | null;
}

export interface Batch {
  readonly id: string;
  readonly status: BatchStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastCompletedAt: string | null;
  readonly expiresAt: string | null;
  readonly expiresInSeconds: number | null;
  readonly totalFiles: number;
  readonly completedFiles: number;
  readonly failedFiles: number;
  readonly pendingFiles: number;
  readonly zipUrl: string | null;
  readonly files: readonly BatchFile[];
}

export async function createBatch(
  files: readonly File[],
  fields: ConvertFields,
  fileOptions?: readonly Partial<ConvertFields>[],
): Promise<Batch> {
  const form = new FormData();
  for (const file of files) form.append('files', file, file.name);

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.append(key, String(value));
  }

  if (fileOptions) form.append('fileOptions', JSON.stringify(fileOptions));

  const response = await fetch('/api/v1/batches', { method: 'POST', body: form });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as Batch;
}

export async function fetchBatch(id: string, signal?: AbortSignal): Promise<Batch> {
  const response = await fetch(`/api/v1/batches/${id}`, { signal });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as Batch;
}

export function fileDownloadUrl(id: string, download = false): string {
  return `/api/v1/files/${id}${download ? '?download=1' : ''}`;
}
