import PQueue from 'p-queue';
import { AppError } from '../core/errors.js';

function withTimeout<T>(task: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AppError('CONVERSION_TIMEOUT', 'Image conversion timed out', 504));
    }, timeoutMs);

    task.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class ConversionQueue {
  private readonly queue: PQueue;

  constructor(concurrency: number) {
    this.queue = new PQueue({ concurrency: Math.max(1, concurrency) });
  }

  get pending(): number {
    return this.queue.pending;
  }

  get size(): number {
    return this.queue.size;
  }

  async run<T>(task: () => Promise<T>, timeoutMs: number): Promise<T> {
    // PQueue reports void when a task is removed before it starts; this queue
    // never calls clear(), so a successful task always returns its value.
    return (await this.queue.add(() => withTimeout(task(), timeoutMs))) as T;
  }

  async drain(): Promise<void> {
    await this.queue.onIdle();
  }
}
