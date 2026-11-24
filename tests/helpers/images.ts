import sharp, { type Sharp } from 'sharp';

function createInput(width = 32, height = 24, alpha = 1): Sharp {
  return sharp({
    create: {
      width,
      height,
      channels: alpha < 1 ? 4 : 3,
      background: { r: 255, g: 87, b: 34, alpha },
    },
  });
}

export function makePng(width?: number, height?: number, alpha?: number): Promise<Buffer> {
  return createInput(width, height, alpha).png().toBuffer();
}

export function makeJpeg(width?: number, height?: number, alpha?: number): Promise<Buffer> {
  return createInput(width, height, alpha).jpeg({ quality: 85 }).toBuffer();
}

export function makeWebp(width?: number, height?: number, alpha?: number): Promise<Buffer> {
  return createInput(width, height, alpha).webp({ quality: 85 }).toBuffer();
}

export function makeAvif(width?: number, height?: number, alpha?: number): Promise<Buffer> {
  return createInput(width, height, alpha).avif({ quality: 60 }).toBuffer();
}

export function makeGif(width?: number, height?: number, alpha?: number): Promise<Buffer> {
  return createInput(width, height, alpha).gif().toBuffer();
}

export function makeTiff(width?: number, height?: number, alpha?: number): Promise<Buffer> {
  return createInput(width, height, alpha).tiff().toBuffer();
}

export function makeSvg(width = 32, height = 24): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" fill="#131b2b"/>
      <circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#ff5722"/>
    </svg>`,
    'utf8',
  );
}

export interface MultipartOptions {
  readonly fields?: Readonly<Record<string, string | number | boolean>>;
  readonly file?: Buffer;
  readonly filename?: string;
  readonly mime?: string;
}

export interface MultipartBody {
  readonly body: Buffer;
  readonly contentType: string;
}

const BOUNDARY = '----openpic-test-boundary';

export interface BatchFileInput {
  readonly buffer: Buffer;
  readonly filename: string;
  readonly mime: string;
}

export function makeBatchMultipart(
  files: readonly BatchFileInput[],
  fields: Readonly<Record<string, string | number | boolean>> = {},
  fileOptions?: unknown,
): MultipartBody {
  const chunks: Buffer[] = [];

  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`,
        'utf8',
      ),
    );
  }

  if (fileOptions !== undefined) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="fileOptions"\r\n\r\n${JSON.stringify(
          fileOptions,
        )}\r\n`,
        'utf8',
      ),
    );
  }

  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }

  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'));

  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${BOUNDARY}`,
  };
}

export function makeMultipart(options: MultipartOptions = {}): MultipartBody {
  const chunks: Buffer[] = [];

  for (const [name, value] of Object.entries(options.fields ?? {})) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`,
        'utf8',
      ),
    );
  }

  if (options.file) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${
          options.filename ?? 'sample.png'
        }"\r\nContent-Type: ${options.mime ?? 'application/octet-stream'}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(options.file);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }

  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'));

  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${BOUNDARY}`,
  };
}
