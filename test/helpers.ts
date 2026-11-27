import { vi } from 'vitest';
import { MonitorHQ, type MonitorHQOptions } from '../src/index.js';

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export type Responder = Response | ((call: Call) => Response | Promise<Response>) | Error;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

export function mockFetch(...queue: Responder[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(call) : next.clone();
  });
  return { fetch: fn as unknown as typeof fetch, calls, fn };
}

export function client(fetchMock: ReturnType<typeof mockFetch>, options: MonitorHQOptions = {}) {
  return new MonitorHQ('mhq_xxx_test_token', { fetch: fetchMock.fetch, ...options });
}

export const BASE = 'https://monitorhq.com.au/api/v1';
export const UUID = '123e4567-e89b-12d3-a456-426614174000';

export const monitoringRow = {
  uuid: UUID,
  entity_name: 'Example Pty Ltd',
  entity_type: 'APTY',
  acn: '123456789',
  abn: '12345678901',
  risk_level: 'high',
  added_at: '2026-01-15T10:00:00+00:00',
  last_checked_at: null,
  consecutive_failures: 0,
  acn_last_checked_at: null,
  abn_last_checked_at: null,
  acn_consecutive_failures: 0,
  abn_consecutive_failures: 0,
  entity_state: null,
};

export function page<T>(data: T[], next: string | null = null, current = 1) {
  return {
    data,
    links: { first: `${BASE}/x?page=1`, last: null, prev: null, next },
    meta: { current_page: current, from: 1, path: `${BASE}/x`, per_page: 15, to: data.length },
  };
}
