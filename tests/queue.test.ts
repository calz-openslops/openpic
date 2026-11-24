import { describe, expect, it } from 'vitest';
import { ConversionQueue } from '../src/jobs/conversion-queue.js';

describe('ConversionQueue', () => {
  it('runs tasks with the configured concurrency', async () => {
    const queue = new ConversionQueue(1);
    let active = 0;
    let peak = 0;

    const task = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    };

    await Promise.all([queue.run(task, 1000), queue.run(task, 1000), queue.run(task, 1000)]);
    expect(peak).toBe(1);
  });

  it('rejects a task that exceeds the conversion timeout', async () => {
    const queue = new ConversionQueue(1);

    await expect(
      queue.run(() => new Promise((resolve) => setTimeout(resolve, 40)), 5),
    ).rejects.toMatchObject({
      code: 'CONVERSION_TIMEOUT',
      statusCode: 504,
    });
  });
});
