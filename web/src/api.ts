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
  readonly notes?: string;
}

export interface FormatsResponse {
  readonly input: readonly ApiFormat[];
  readonly output: readonly ApiFormat[];
  readonly limits: {
    readonly maxFileSizeBytes: number;
    readonly maxPixels: number;
    readonly maxFilesPerBatch: number;
    readonly conversionTimeoutSeconds: number;
    readonly conversionConcurrency: number;
  };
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
