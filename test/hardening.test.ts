import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ConnectionError, MonitorHQ, MonitorHQError, VERSION } from '../src/index.js';
import { BASE, UUID, client, json, mockFetch, monitoringRow, page } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('API key and baseUrl safety', () => {
  it('rejects a malformed key without echoing it', () => {
    for (const key of ['mhq_secret\nX-Evil: 1', 'mhq secret', 'mhq_ésecret']) {
      let message = '';
      try {
        new MonitorHQ(key);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/not allowed/);
      expect(message).not.toContain('secret');
    }
  });

  it('ConnectionError uses a fixed message and carries no cause', async () => {
    const m = mockFetch(new TypeError('fetch failed for Bearer mhq_xxx_test_token'));
    const err = (await client(m, { maxRetries: 0 }).account.get().catch((e) => e)) as ConnectionError;
    expect(err).toBeInstanceOf(ConnectionError);
    expect(JSON.stringify([err.message, (err as { cause?: unknown }).cause])).not.toContain('mhq_xxx_test_token');
    expect((err as { cause?: unknown }).cause).toBeUndefined();
  });

  it('rejects a non-printable userAgentSuffix', () => {
    expect(() => new MonitorHQ('mhq_xxx', { userAgentSuffix: 'a\nb' })).toThrow(/printable/);
  });

  it('requires https except for localhost', () => {
    expect(() => new MonitorHQ('mhq_key_1', { baseUrl: 'http://monitorhq.example.test/api/v1' })).toThrow(/https/);
    expect(() => new MonitorHQ('mhq_key_1', { baseUrl: 'ftp://x.test' })).toThrow(/https/);
    expect(() => new MonitorHQ('mhq_key_1', { baseUrl: 'nonsense' })).toThrow(/valid URL/);
    for (const url of ['http://localhost:8000/api/v1', 'http://127.0.0.1/api/v1', 'http://[::1]:9000/api/v1', 'https://x.test/api/v1']) {
      expect(() => new MonitorHQ('mhq_key_1', { baseUrl: url })).not.toThrow();
    }
    try {
      new MonitorHQ('mhq_key_1', { baseUrl: 'http://user:pw@x.test' });
    } catch (e) {
      expect((e as Error).message).not.toContain('pw');
    }
  });

  it('never follows redirects', async () => {
    const seen: Array<RequestInit | undefined> = [];
    const f = (async (_u: string, init?: RequestInit) => {
      seen.push(init);
      return json({ data: {} });
    }) as unknown as typeof fetch;
    await new MonitorHQ('mhq_xxx', { fetch: f }).account.get();
    expect(seen[0]!.redirect).toBe('error');
  });
});

describe('uuid path safety', () => {
  it('rejects dot segments and anything not uuid shaped, sending nothing', async () => {
    const m = mockFetch(json({}));
    const c = client(m);
    for (const bad of ['.', '..', '../account', 'x'.repeat(36), `${UUID}/history`, '%2e%2e']) {
      await expect(c.monitorings.get(bad)).rejects.toBeInstanceOf(MonitorHQError);
      await expect(c.monitorings.history('..')).rejects.toThrow(/uuid format/);
      await expect(c.monitorings.stop(bad)).rejects.toBeInstanceOf(MonitorHQError);
    }
    expect(m.calls).toHaveLength(0);
  });
});

describe('pagination guards', () => {
  const row = (n: number) => ({ ...monitoringRow, uuid: `u${n}` });

  it('stops at maxPages', async () => {
    const m = mockFetch(json(page([row(1)], `${BASE}/x?page=2`)));
    let n = 0;
    for await (const _ of client(m).monitorings.listAll({ maxPages: 3 })) n++;
    expect(m.calls.length).toBeLessThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(3);
  });

  it('stops when the server repeats the same next link', async () => {
    const m = mockFetch(json(page([row(1)], `${BASE}/x?page=2`)));
    for await (const _ of client(m).monitorings.listAll()) {
    }
    expect(m.calls).toHaveLength(2);
  });

  it('historyAll honours maxPages and the repeated link rule too', async () => {
    const m = mockFetch(json(page([{ history_id: 1, type: 'a', metadata: [] }], 'same')));
    for await (const _ of client(m).monitorings.historyAll(UUID)) {
    }
    expect(m.calls).toHaveLength(2);
    const m2 = mockFetch(json({ ...page([{ history_id: 1, type: 'a', metadata: [] }]), links: { first: null, last: null, prev: null, next: 'n' } }));
    let calls = 0;
    const c = client(m2);
    for await (const _ of c.monitorings.historyAll(UUID, { maxPages: 1 })) calls++;
    expect(m2.calls).toHaveLength(1);
    expect(calls).toBe(1);
  });
});

describe('report size cap', () => {
  const pdfHeaders = { 'Content-Type': 'application/pdf' };

  it('rejects when Content-Length is over the cap, without reading', async () => {
    const m = mockFetch(new Response(new Uint8Array(10), { headers: { ...pdfHeaders, 'Content-Length': '999999999' } }));
    await expect(client(m, { maxReportBytes: 100 }).monitorings.report(UUID)).rejects.toThrow(/limit/);
  });

  it('counts bytes when there is no Content-Length', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });
    const m = mockFetch(() => new Response(stream, { headers: pdfHeaders }));
    await expect(client(m, { maxReportBytes: 100 }).monitorings.report(UUID)).rejects.toBeInstanceOf(MonitorHQError);
  });

  it('allows a report at or under the cap', async () => {
    const m = mockFetch(new Response(new Uint8Array(100), { headers: pdfHeaders }));
    const res = await client(m, { maxReportBytes: 100 }).monitorings.report(UUID);
    expect(res.data.byteLength).toBe(100);
  });

  it('does not retry an oversized report', async () => {
    const m = mockFetch(() => new Response(new Uint8Array(200), { headers: pdfHeaders }));
    await expect(client(m, { maxReportBytes: 100 }).monitorings.report(UUID)).rejects.toThrow();
    expect(m.calls).toHaveLength(1);
  });
});

describe('identifier whitespace', () => {
  it('add strips whitespace from acn and abn', async () => {
    const m = mockFetch(json({ message: 'ok', data: monitoringRow }, 201));
    await client(m).monitorings.add({ acn: ' 123 456 789 ', abn: '12 345 678 901', risk_level: 'high' });
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ acn: '123456789', abn: '12345678901', risk_level: 'high' });
  });

  it('bulkAdd strips whitespace too and leaves other fields alone', async () => {
    const m = mockFetch(json({ message: 'ok', summary: { total: 1, succeeded: 1, failed: 0 }, results: [] }));
    await client(m).monitorings.bulkAdd([{ abn: '12 345 678 901', risk_level: 'low' }]);
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ entities: [{ abn: '12345678901', risk_level: 'low' }] });
  });
});

describe('maxRetryAfterSeconds', () => {
  it('surfaces a Retry-After above the configured cap', async () => {
    const m = mockFetch(json({}, 429, { 'Retry-After': '10' }));
    await expect(client(m, { maxRetryAfterSeconds: 5 }).account.get()).rejects.toMatchObject({ retryAfterSeconds: 10 });
    expect(m.calls).toHaveLength(1);
  });
});

describe('version', () => {
  it('matches package.json', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});
