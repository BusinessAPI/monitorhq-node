import { ConnectionError, MonitorHQError, TimeoutError, errorFromResponse } from './errors.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type QueryValue = string | number | boolean | Date | null | undefined;

export interface HttpClientOptions {
  apiKey: string;
  baseUrl: string;
  fetch: FetchLike;
  timeoutMs: number;
  maxRetries: number;
  userAgent: string;
  maxRetryAfterSeconds: number;
  maxReportBytes: number;
}

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  binary?: boolean;
}

export interface HttpResponse {
  status: number;
  headers: Headers;
  json: unknown;
  bytes: Uint8Array | null;
}

export const DEFAULT_MAX_REPORT_BYTES = 50 * 1024 * 1024;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8000;

export function parseRetryAfter(value: string | null, nowMs: number = Date.now()): number | null {
  if (value === null || value.trim() === '') return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - nowMs) / 1000));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function encodeQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null) continue;
    const value = raw instanceof Date ? raw.toISOString() : typeof raw === 'boolean' ? (raw ? 'true' : 'false') : String(raw);
    params.append(key, value);
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

export class HttpClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #maxRetries: number;
  readonly #userAgent: string;
  readonly #maxRetryAfterSeconds: number;
  readonly #maxReportBytes: number;

  constructor(options: HttpClientOptions) {
    this.#apiKey = options.apiKey;
    this.#baseUrl = options.baseUrl;
    this.#fetch = options.fetch;
    this.#timeoutMs = options.timeoutMs;
    this.#maxRetries = options.maxRetries;
    this.#userAgent = options.userAgent;
    this.#maxRetryAfterSeconds = options.maxRetryAfterSeconds;
    this.#maxReportBytes = options.maxReportBytes;
  }

  async request(options: RequestOptions): Promise<HttpResponse> {
    const url = `${this.#baseUrl}${options.path}${encodeQuery(options.query)}`;
    const idempotent = options.method === 'GET' || options.method === 'DELETE';
    let attempt = 0;

    for (;;) {
      let result: HttpResponse;
      try {
        result = await this.#once(url, options);
      } catch (error) {
        if (error instanceof ConnectionError && idempotent && attempt < this.#maxRetries) {
          await sleep(this.#backoffMs(attempt));
          attempt++;
          continue;
        }
        throw error;
      }

      if (result.status === 429 && attempt < this.#maxRetries) {
        const retryAfter = parseRetryAfter(result.headers.get('retry-after'));
        if (retryAfter === null || retryAfter <= this.#maxRetryAfterSeconds) {
          await sleep(retryAfter === null ? this.#backoffMs(attempt) : retryAfter * 1000);
          attempt++;
          continue;
        }
      } else if (result.status >= 500 && idempotent && attempt < this.#maxRetries) {
        await sleep(this.#backoffMs(attempt));
        attempt++;
        continue;
      }

      if (result.status >= 200 && result.status < 300) return result;
      throw errorFromResponse(
        result.status,
        result.json,
        result.headers.get('x-request-id') ?? result.headers.get('request-id') ?? undefined,
        parseRetryAfter(result.headers.get('retry-after')),
      );
    }
  }

  #backoffMs(attempt: number): number {
    const ceiling = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
    return Math.floor(Math.random() * ceiling);
  }

  async #readCapped(response: Response): Promise<Uint8Array> {
    const limit = this.#maxReportBytes;
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > limit) {
      void response.body?.cancel().catch(() => undefined);
      throw tooBig(limit);
    }
    if (!response.body) {
      const all = new Uint8Array(await response.arrayBuffer());
      if (all.byteLength > limit) throw tooBig(limit);
      return all;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw tooBig(limit);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async #once(url: string, options: RequestOptions): Promise<HttpResponse> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#timeoutMs);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: options.binary ? 'application/pdf, application/json' : 'application/json',
      'User-Agent': this.#userAgent,
    };
    const init: RequestInit = { method: options.method, headers, signal: controller.signal, redirect: 'error' };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    try {
      const response = await this.#fetch(url, init);
      const ok = response.status >= 200 && response.status < 300;
      if (options.binary && ok) {
        const bytes = await this.#readCapped(response);
        return { status: response.status, headers: response.headers, json: null, bytes };
      }
      const text = await response.text();
      return { status: response.status, headers: response.headers, json: parseJson(text, ok), bytes: null };
    } catch (error) {
      if (error instanceof MonitorHQError) throw error;
      if (timedOut) {
        throw new TimeoutError(`MonitorHQ request timed out after ${this.#timeoutMs}ms`);
      }
      // Fixed message, and the underlying error is dropped: it can echo request details.
      throw new ConnectionError('Could not reach MonitorHQ (network error). Check the connection and baseUrl.');
    } finally {
      clearTimeout(timer);
    }
  }
}

function tooBig(limit: number): MonitorHQError {
  return new MonitorHQError(`The report is larger than the ${limit} byte limit (maxReportBytes), so it was not downloaded.`);
}

function parseJson(text: string, ok: boolean): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    if (ok) {
      throw new MonitorHQError('MonitorHQ returned a response that is not valid JSON');
    }
    return text;
  }
}
