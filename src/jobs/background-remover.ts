import type { BackgroundRemovalRequest, BackgroundRemovalService } from '../core/background.js';
import { AppError } from '../core/errors.js';
import type { ConversionQueue } from './conversion-queue.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface SidecarErrorBody {
  readonly error?: { readonly message?: string };
  readonly detail?: string;
}

async function readSidecarMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as SidecarErrorBody;
    return body.error?.message ?? body.detail ?? response.statusText;
  } catch {
    return response.statusText;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

/**
 * HTTP client for the bg-remover sidecar. The queue keeps background removal
 * serialized even when the general conversion queue runs multiple jobs.
 */
export class HttpBackgroundRemover implements BackgroundRemovalService {
  constructor(
    private readonly baseUrl: string,
    private readonly queue: ConversionQueue,
  ) {}

  async remove(input: Buffer, request: BackgroundRemovalRequest): Promise<Buffer> {
    return this.queue.run(async () => {
      const form = new FormData();
      form.append('file', new Blob([input], { type: 'image/png' }), 'input.png');
      form.append('model', request.model);
      if (request.alphaMatting) {
        form.append('alpha_matting', 'true');
      }

      let response: Response;
      try {
        response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/remove`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(request.timeoutMs),
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new AppError('BACKGROUND_TIMEOUT', 'Background removal timed out', 504);
        }
        throw new AppError(
          'BACKGROUND_UNAVAILABLE',
          'Background removal service is unavailable',
          503,
        );
      }

      if (!response.ok) {
        const message = await readSidecarMessage(response);
        if (response.status === 413) {
          throw new AppError('IMAGE_TOO_LARGE', message, 413);
        }
        if (response.status === 415) {
          throw new AppError('UNSUPPORTED_FORMAT', message, 415);
        }
        if (response.status === 507) {
          throw new AppError(
            'BACKGROUND_OUT_OF_MEMORY',
            'Background removal ran out of memory',
            503,
          );
        }
        if (response.status >= 500) {
          throw new AppError('BACKGROUND_UNAVAILABLE', 'Background removal service failed', 503);
        }
        throw new AppError(
          'BACKGROUND_REQUEST_FAILED',
          message || 'Background removal rejected the image',
          400,
        );
      }

      const data = Buffer.from(await response.arrayBuffer());
      if (!data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        throw new AppError(
          'BACKGROUND_INVALID_RESPONSE',
          'Background removal service returned invalid data',
          502,
        );
      }
      return data;
    }, request.timeoutMs);
  }

  async health(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/health`, {
        signal: AbortSignal.timeout(2_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
