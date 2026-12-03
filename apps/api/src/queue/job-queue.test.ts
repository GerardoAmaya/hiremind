import { describe, expect, it, vi } from 'vitest';
import { InlineJobQueue, type JobDefinition } from './job-queue.js';

class Transient extends Error {}

function definition(
  handle: JobDefinition<{ id: string }>['handle'],
  attempts = 3,
): JobDefinition<{ id: string }> & { failures: unknown[] } {
  const failures: unknown[] = [];
  return {
    name: 'test',
    attempts,
    handle,
    isRetryable: (error) => error instanceof Transient,
    onFailure: (_payload, error) => {
      failures.push(error);
      return Promise.resolve();
    },
    failures,
  };
}

describe('InlineJobQueue', () => {
  it('schedules jobs with runAt, dedupes them and never blocks drain()', async () => {
    const queue = new InlineJobQueue({ baseDelayMs: 1 });
    const handle = vi.fn(() => Promise.resolve());
    queue.register(definition(handle));
    const runAt = new Date(Date.now() + 60 * 60_000);
    await queue.enqueue('test', { id: 'later' }, { runAt, dedupeKey: 'k1' });
    await queue.enqueue('test', { id: 'later' }, { runAt, dedupeKey: 'k1' });
    await queue.drain();
    expect(handle).not.toHaveBeenCalled();
    expect(queue.scheduledJobs()).toEqual([
      { key: 'k1', name: 'test', payload: { id: 'later' }, runAt },
    ]);
    await queue.fireScheduled('test');
    expect(handle).toHaveBeenCalledTimes(1);
    expect(queue.scheduledJobs()).toEqual([]);
    // Una hora ya pasada corre de inmediato; stop() descarta lo programado.
    await queue.enqueue('test', { id: 'past' }, { runAt: new Date(Date.now() - 1000) });
    await queue.drain();
    expect(handle).toHaveBeenCalledTimes(2);
    await queue.enqueue('test', { id: 'x' }, { runAt });
    queue.stop();
    expect(queue.scheduledJobs()).toEqual([]);
  });

  it('runs a job in the background', async () => {
    const queue = new InlineJobQueue({ baseDelayMs: 1 });
    const handle = vi.fn(() => Promise.resolve());
    queue.register(definition(handle));
    await queue.enqueue('test', { id: '1' });
    await queue.drain();
    expect(handle).toHaveBeenCalledWith({ id: '1' }, 1);
  });

  it('retries retryable errors with backoff and stops after success', async () => {
    const queue = new InlineJobQueue({ baseDelayMs: 1 });
    let calls = 0;
    const def = definition(() => {
      calls += 1;
      return calls < 3 ? Promise.reject(new Transient()) : Promise.resolve();
    });
    queue.register(def);
    await queue.enqueue('test', { id: '1' });
    await queue.drain();
    expect(calls).toBe(3);
    expect(def.failures).toEqual([]);
  });

  it('calls onFailure once when attempts run out or the error is not retryable', async () => {
    const queue = new InlineJobQueue({ baseDelayMs: 1 });
    const exhausted = definition(() => Promise.reject(new Transient()), 2);
    queue.register(exhausted);
    await queue.enqueue('test', { id: '1' });
    await queue.drain();
    expect(exhausted.failures).toHaveLength(1);

    const other = new InlineJobQueue({ baseDelayMs: 1 });
    let calls = 0;
    const fatal = definition(() => {
      calls += 1;
      return Promise.reject(new Error('fatal'));
    });
    other.register(fatal);
    await other.enqueue('test', { id: '1' });
    await other.drain();
    expect(calls).toBe(1);
    expect(fatal.failures).toHaveLength(1);
  });

  it('rejects unknown jobs and duplicate registrations', async () => {
    const queue = new InlineJobQueue();
    await expect(queue.enqueue('missing', {})).rejects.toThrow(/Unknown job/);
    queue.register(definition(() => Promise.resolve()));
    expect(() => {
      queue.register(definition(() => Promise.resolve()));
    }).toThrow(/already registered/);
  });
});
