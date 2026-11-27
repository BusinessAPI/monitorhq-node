import { MonitorHQError } from './errors.js';
import { DEFAULT_MAX_REPORT_BYTES, HttpClient, type FetchLike } from './http.js';
import { AccountResource } from './resources/account.js';
import { IdentifiersResource } from './resources/identifiers.js';
import { MonitoringsResource } from './resources/monitorings.js';
import { SubscriptionResource } from './resources/subscription.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://monitorhq.com.au/api/v1';

export interface MonitorHQOptions {
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  maxRetries?: number;
  maxRetryAfterSeconds?: number;
  maxReportBytes?: number;
  userAgentSuffix?: string;
}

function assertSafeBaseUrl(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new MonitorHQError('baseUrl is not a valid URL.');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new MonitorHQError('baseUrl must use https (http is only allowed for localhost, 127.0.0.1 and [::1]).');
  }
}

/** Client for the MonitorHQ API. `apiKey` is a Bearer token created in MonitorHQ. */
export class MonitorHQ {
  readonly account: AccountResource;
  readonly subscription: SubscriptionResource;
  readonly identifiers: IdentifiersResource;
  readonly monitorings: MonitoringsResource;

  constructor(apiKey: string, options: MonitorHQOptions = {}) {
    if (typeof apiKey !== 'string' || apiKey.trim() === '') {
      throw new MonitorHQError('A MonitorHQ API key is required: new MonitorHQ(apiKey)');
    }
    if (!/^[\x21-\x7E]+$/.test(apiKey.trim())) {
      throw new MonitorHQError('The MonitorHQ API key contains characters that are not allowed in a token (spaces, line breaks or non-ASCII). Check how it was loaded.');
    }
    if (options.userAgentSuffix !== undefined && !/^[\x20-\x7E]*$/.test(options.userAgentSuffix)) {
      throw new MonitorHQError('userAgentSuffix must be printable ASCII.');
    }
    const fetchImpl = options.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    if (!fetchImpl) {
      throw new MonitorHQError('No global fetch found. Use Node 18 or newer, or pass a fetch implementation in the options.');
    }

    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    assertSafeBaseUrl(baseUrl);
    const suffix = options.userAgentSuffix ? ` ${options.userAgentSuffix}` : '';
    const http = new HttpClient({
      apiKey: apiKey.trim(),
      baseUrl,
      fetch: fetchImpl,
      timeoutMs: options.timeoutMs ?? 30_000,
      maxRetries: Math.max(0, options.maxRetries ?? 2),
      maxRetryAfterSeconds: options.maxRetryAfterSeconds ?? 30,
      maxReportBytes: options.maxReportBytes ?? DEFAULT_MAX_REPORT_BYTES,
      userAgent: `monitorhq-node/${VERSION}${suffix}`,
    });

    this.account = new AccountResource(http);
    this.subscription = new SubscriptionResource(http);
    this.identifiers = new IdentifiersResource(http);
    this.monitorings = new MonitoringsResource(http);
  }

  toJSON(): { client: string } {
    return { client: 'MonitorHQ' };
  }
}
