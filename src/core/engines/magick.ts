import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../errors.js';
import type { FormatSpec } from '../formats.js';

export interface MagickLimits {
  readonly maxPixels: number;
  readonly timeoutMs: number;
  readonly maxOutputBytes?: number;
}

export interface WideDecodeOptions {
  readonly autoOrient: boolean;
  readonly keepMetadata: boolean;
  readonly limits: MagickLimits;
}

export interface WideEncodeOptions {
  readonly quality: number;
  readonly lossless: boolean;
  readonly limits: MagickLimits;
}

const MAX_STDERR_BYTES = 64 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024 * 1024;
const MAX_DIMENSION = 50_000;

export function magickBinary(): string {
  const configured = process.env.MAGICK_BIN?.trim();
  return configured && configured.length > 0 ? configured : 'magick';
}

function limitArgs(limits: MagickLimits): string[] {
  return [
    '-limit',
    'memory',
    '256MiB',
    '-limit',
    'map',
    '512MiB',
    '-limit',
    'disk',
    '1GiB',
    '-limit',
    'time',
    String(Math.max(1, Math.ceil(limits.timeoutMs / 1000))),
    '-limit',
    'width',
    String(MAX_DIMENSION),
    '-limit',
    'height',
    String(MAX_DIMENSION),
    '-limit',
    'area',
    String(limits.maxPixels),
    '-limit',
    'list-length',
    '64',
    '-limit',
    'thread',
    '2',
  ];
}

function mapMagickError(stderr: string): AppError {
  const text = stderr.toLowerCase();

  if (/time limit|timed out|timeout/.test(text)) {
    return new AppError('CONVERSION_TIMEOUT', 'Image conversion timed out', 504);
  }
  if (
    /memory allocation|cache resources|insufficient memory|disk limit|resource limit|width or height exceeds|area limit/.test(
      text,
    )
  ) {
    return new AppError('IMAGE_TOO_LARGE', 'The image exceeds the configured limits', 413);
  }
  if (/not authorized|security policy/.test(text)) {
    return new AppError(
      'UNSUPPORTED_FORMAT',
      'This image format is blocked by the security policy',
      415,
    );
  }
  if (/no decode delegate|no encode delegate|unsupported|not supported/.test(text)) {
    return new AppError('UNSUPPORTED_FORMAT', 'Unsupported or unrecognized image format', 415);
  }
  if (
    /corrupt|truncated|premature|invalid|unexpected|improper image header|insufficient image data|unable to read|unable to open image|no such file/.test(
      text,
    )
  ) {
    return new AppError('INVALID_IMAGE', 'The image could not be decoded', 422);
  }

  return new AppError('CONVERSION_FAILED', 'Image conversion failed', 500);
}

function killProcessTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // The process already exited.
    }
  }
}

export async function runMagick(
  args: readonly string[],
  options: {
    readonly input?: Buffer;
    readonly timeoutMs: number;
    readonly maxOutputBytes?: number;
  },
): Promise<Buffer> {
  const binary = magickBinary();
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(binary, [...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: process.env,
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let outputTooLarge = false;
    let settled = false;

    const timer = setTimeout(
      () => {
        timedOut = true;
        killProcessTree(child.pid);
      },
      Math.max(1, options.timeoutMs),
    );

    const settle = (error: AppError | null, output?: Buffer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(output ?? Buffer.alloc(0));
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxOutputBytes) {
        outputTooLarge = true;
        killProcessTree(child.pid);
        return;
      }
      stdout.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBytes >= MAX_STDERR_BYTES) return;
      const remaining = MAX_STDERR_BYTES - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderr.push(slice);
      stderrBytes += slice.length;
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        settle(
          new AppError('CONVERSION_FAILED', 'ImageMagick is not available on this system', 500),
        );
        return;
      }
      settle(new AppError('CONVERSION_FAILED', 'Image conversion failed', 500));
    });

    child.stdin.on('error', () => {
      // The child may exit before consuming the whole input (for example on a
      // policy rejection). The close handler reports the real failure.
    });

    child.on('close', (code, signal) => {
      if (timedOut) {
        settle(new AppError('CONVERSION_TIMEOUT', 'Image conversion timed out', 504));
        return;
      }
      if (outputTooLarge) {
        settle(new AppError('OUTPUT_TOO_LARGE', 'The converted image is too large', 413));
        return;
      }
      if (code !== 0 || signal !== null) {
        settle(mapMagickError(Buffer.concat(stderr).toString('utf8')));
        return;
      }
      settle(null, Buffer.concat(stdout));
    });

    if (options.input) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

function coderFor(format: FormatSpec): string {
  return format.coder ?? format.id.toUpperCase();
}

/**
 * Decodes a wide/RAW input to an 8-bit sRGB PNG using ImageMagick. The PNG is
 * then handed to sharp for the shared resize/format pipeline.
 */
export async function decodeWide(
  input: Buffer,
  format: FormatSpec,
  options: WideDecodeOptions,
): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'openpic-im-'));

  try {
    const inputPath = join(directory, 'input.bin');
    await writeFile(inputPath, input, { mode: 0o600 });

    const args = [
      ...limitArgs(options.limits),
      `${coderFor(format)}:${inputPath}[0]`,
      ...(options.autoOrient ? ['-auto-orient'] : []),
      '-colorspace',
      'sRGB',
      '-depth',
      '8',
      ...(options.keepMetadata ? [] : ['-strip']),
      'png:-',
    ];

    return await runMagick(args, {
      timeoutMs: options.limits.timeoutMs,
      maxOutputBytes: options.limits.maxOutputBytes,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * Encodes a processed PNG with ImageMagick for formats sharp cannot write.
 */
export async function encodeWide(
  png: Buffer,
  format: FormatSpec,
  options: WideEncodeOptions,
): Promise<Buffer> {
  const args = [...limitArgs(options.limits), 'png:-'];

  if (format.id === 'jxl') {
    if (options.lossless) args.push('-define', 'jxl:lossless=true', '-quality', '100');
    else args.push('-quality', String(options.quality));
  } else if (format.id === 'jp2') {
    if (options.lossless) args.push('-define', 'jp2:lossless=true', '-quality', '100');
    else args.push('-quality', String(options.quality));
  }

  args.push('-colorspace', 'sRGB', '-depth', '8', `${coderFor(format)}:-`);

  return runMagick(args, {
    input: png,
    timeoutMs: options.limits.timeoutMs,
    maxOutputBytes: options.limits.maxOutputBytes,
  });
}
