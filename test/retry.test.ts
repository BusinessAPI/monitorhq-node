import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionError, RateLimitError, ServerError, TimeoutError } from '../src/index.js';
import { UUID, client, json, mockFetch, monitoringRow, page } from './helpers.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.999);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle<T>(promise: Promise<T>): Promise<PromiseSettledResult<T>> {
  const wrapped = promise.then(
    (value) => ({ status: 'fulfilled', value }) as const,
    (reason) => ({ status: 'rejected', reason }) as const,
  );
  await vi.advanceTimersByTimeAsync(120_000);
  return wrapped;
}

describe('retries', () => {
  it('retries GET on 5xx with backoff and then succeeds', async () => {
    const m = mockFetch(json({}, 503), json({}, 500), json(page([monitoringRow])));
    const result = await settle(client(m).monitorings.list());
    expect(result.status).toBe('fulfilled');
    expect(m.calls).toHaveLength(3);
  });

  it('backs off exponentially, bounded by jitter', async () => {
    const m = mockFetch(json({}, 500), json({}, 500), json(page([])));
    const promise = client(m).monitorings.list();
    await vi.advanceTimersByTimeAsync(499);
    expect(m.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1000);
    await promise;
    expect(m.calls).toHaveLength(3);
  });

  it('gives up after maxRetries and throws the last error', async () => {
    const m = mockFetch(json({ message: 'down' }, 503));
    const result = await settle(client(m, { maxRetries: 2 }).monitorings.list());
    expect(m.calls).toHaveLength(3);
    expect(result.status === 'rejected' && result.reason).toBeInstanceOf(ServerError);
  });

  it('retries DELETE on 5xx (stop is idempotent)', async () => {
    const m = mockFetch(json({}, 502), json({ message: 'Monitoring stopped successfully' }));
    const result = await settle(client(m).monitorings.stop(UUID));
    expect(result.status).toBe('fulfilled');
    expect(m.calls).toHaveLength(2);
  });

  it('retries GET on a network error', async () => {
    const m = mockFetch(new TypeError('fetch failed'), json(page([])));
    const result = await settle(client(m).monitorings.list());
    expect(result.status).toBe('fulfilled');
    expect(m.calls).toHaveLength(2);
  });

  it('never retries POST or PUT on 5xx', async () => {
    const post = mockFetch(json({ message: 'x' }, 500));
    const r1 = await settle(client(post).monitorings.add({ acn: '123456789', risk_level: 'high' }));
    expect(r1.status).toBe('rejected');
    expect(post.calls).toHaveLength(1);

    const put = mockFetch(json({ message: 'x' }, 503));
    const r2 = await settle(client(put).monitorings.update(UUID, { risk_level: 'low' }));
    expect(r2.status).toBe('rejected');
    expect(put.calls).toHaveLength(1);
  });

  it('never retries POST or PUT after a network error', async () => {
    const m = mockFetch(new TypeError('fetch failed'));
    const result = await settle(client(m).monitorings.add({ acn: '123456789', risk_level: 'high' }));
    expect(result.status === 'rejected' && result.reason).toBeInstanceOf(ConnectionError);
    expect(m.calls).toHaveLength(1);
  });

  it('retries a POST on 429, honouring Retry-After', async () => {
    const m = mockFetch(json({ message: 'slow down' }, 429, { 'Retry-After': '3' }), json({ message: 'ok', data: monitoringRow }, 201));
    const promise = client(m).monitorings.add({ acn: '123456789', risk_level: 'high' });
    await vi.advanceTimersByTimeAsync(2999);
    expect(m.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(m.calls).toHaveLength(2);
  });

  it('does not wait for a Retry-After above the cap and surfaces it instead', async () => {
    const m = mockFetch(json({ message: 'slow down' }, 429, { 'Retry-After': '120' }));
    const result = await settle(client(m).monitorings.list());
    expect(m.calls).toHaveLength(1);
    expect(result.status === 'rejected' && result.reason).toBeInstanceOf(RateLimitError);
    expect((result as PromiseRejectedResult).reason.retryAfterSeconds).toBe(120);
  });

  it('429 with no Retry-After falls back to backoff', async () => {
    const m = mockFetch(json({}, 429), json(page([])));
    const result = await settle(client(m).monitorings.list());
    expect(result.status).toBe('fulfilled');
    expect(m.calls).toHaveLength(2);
  });

  it('maxRetries 0 disables retrying', async () => {
    const m = mockFetch(json({}, 429, { 'Retry-After': '1' }));
    const result = await settle(client(m, { maxRetries: 0 }).monitorings.list());
    expect(result.status).toBe('rejected');
    expect(m.calls).toHaveLength(1);
  });

  it('does not retry client errors', async () => {
    const m = mockFetch(json({ message: 'nope' }, 404));
    await settle(client(m).monitorings.get(UUID));
    expect(m.calls).toHaveLength(1);
  });
});

describe('timeouts', () => {
  function hangingFetch() {
    const calls: number[] = [];
    const fetch = ((_: string, init?: RequestInit) => {
      calls.push(1);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, calls };
  }

  it('raises TimeoutError for a POST and does not retry it', async () => {
    const h = hangingFetch();
    const c = new (await import('../src/index.js')).MonitorHQ('mhq_xxx', { fetch: h.fetch, timeoutMs: 1000 });
    const result = await settle(c.monitorings.add({ acn: '123456789', risk_level: 'high' }));
    expect(result.status === 'rejected' && result.reason).toBeInstanceOf(TimeoutError);
    expect(h.calls).toHaveLength(1);
  });

  it('retries a GET that timed out', async () => {
    const h = hangingFetch();
    const c = new (await import('../src/index.js')).MonitorHQ('mhq_xxx', { fetch: h.fetch, timeoutMs: 1000, maxRetries: 1 });
    const result = await settle(c.monitorings.list());
    expect(result.status === 'rejected' && result.reason).toBeInstanceOf(TimeoutError);
    expect(h.calls).toHaveLength(2);
  });
});
