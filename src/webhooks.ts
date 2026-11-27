import { normalizeEventType } from './event-types.js';
import { WebhookPayloadError, WebhookSignatureError } from './errors.js';
import type { ChangeDetectedWebhook, WebhookChangeEvent, WebhookEvent } from './types.js';

export { EVENT_TYPES, isKnownEventType, normalizeEventType } from './event-types.js';
export type { EventType, HistorySource } from './event-types.js';
export { WebhookPayloadError, WebhookSignatureError } from './errors.js';
export type {
  ChangeDetectedWebhook,
  GenericWebhookEvent,
  RegisterEventMetadata,
  RegisterWebhookEvent,
  TestWebhook,
  TradeMarkEventMetadata,
  TradeMarkWebhookEvent,
  WebhookChangeEvent,
  WebhookEvent,
} from './types.js';

export const SIGNATURE_HEADER = 'X-Monitorhq-Signature';

export interface VerifyOptions {
  toleranceSeconds?: number;
  now?: number | Date;
}

export type RawBody = string | Uint8Array | ArrayBuffer | ArrayBufferView;

const encoder = new TextEncoder();
const HEX_64 = /^[0-9a-fA-F]{64}$/;

async function getSubtle(): Promise<SubtleCrypto> {
  const globalCrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (globalCrypto?.subtle) return globalCrypto.subtle;
  // Node 18 has no global `crypto`; its Web Crypto lives in node:crypto.
  const moduleName = 'node:crypto';
  const nodeCrypto = (await import(moduleName)) as unknown as { webcrypto: Crypto };
  return nodeCrypto.webcrypto.subtle;
}

function toBytes(body: unknown): Uint8Array | null {
  if (typeof body === 'string') return encoder.encode(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (Object.prototype.toString.call(body) === '[object ArrayBuffer]') return new Uint8Array(body as ArrayBuffer);
  return null;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

interface ParsedHeader {
  timestamp: number;
  signatures: string[];
}

function parseHeader(header: string | null | undefined): ParsedHeader | null {
  if (typeof header !== 'string' || header.trim() === '') return null;
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const index = part.indexOf('=');
    if (index === -1) return null;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't') {
      if (timestamp !== null || !/^\d{1,12}$/.test(value)) return null;
      timestamp = value;
    } else if (key === 'v1') {
      if (HEX_64.test(value)) signatures.push(value);
    }
  }
  if (timestamp === null || signatures.length === 0) return null;
  return { timestamp: Number(timestamp), signatures };
}

function nowSeconds(now: number | Date | undefined): number {
  const value = now instanceof Date ? Math.floor(now.getTime() / 1000) : typeof now === 'number' ? now : now === undefined ? Math.floor(Date.now() / 1000) : NaN;
  if (!Number.isFinite(value)) throw new TypeError('verify option "now" must be a finite number of unix seconds or a valid Date.');
  return value;
}

function toleranceOf(options: VerifyOptions): number {
  const value = options.toleranceSeconds ?? 300;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError('toleranceSeconds must be a finite number of seconds, zero or more.');
  }
  return value;
}

/** True when the header matches the raw body and is inside the tolerance. Bad input returns false; a bad option throws TypeError. */
export async function verifyWebhookSignature(
  rawBody: RawBody,
  signatureHeader: string | string[] | null | undefined,
  secret: string,
  options: VerifyOptions = {},
): Promise<boolean> {
  const tolerance = toleranceOf(options);
  const now = nowSeconds(options.now);

  if (typeof secret !== 'string' || secret === '') return false;
  if (typeof signatureHeader !== 'string') return false;
  const parsed = parseHeader(signatureHeader);
  if (!parsed) return false;
  const body = toBytes(rawBody);
  if (!body) return false;

  if (Math.abs(now - parsed.timestamp) > tolerance) return false;

  const subtle = await getSubtle();
  const key = await subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);

  const prefix = encoder.encode(`${parsed.timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix, 0);
  signed.set(body, prefix.length);

  let matched = false;
  for (const signature of parsed.signatures) {
    // Evaluate every candidate so timing does not reveal which one was checked first.
    const ok = await subtle.verify('HMAC', key, hexToBytes(signature), signed);
    matched = matched || ok;
  }
  return matched;
}

/** Verifies the signature, then returns the typed event. Throws WebhookSignatureError or WebhookPayloadError. */
export async function constructWebhookEvent(
  rawBody: RawBody,
  signatureHeader: string | string[] | null | undefined,
  secret: string,
  options: VerifyOptions = {},
): Promise<WebhookEvent> {
  const valid = await verifyWebhookSignature(rawBody, signatureHeader, secret, options);
  if (!valid) {
    throw new WebhookSignatureError('Webhook signature is missing, malformed, expired or does not match');
  }

  const text = typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(toBytes(rawBody) as Uint8Array);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new WebhookPayloadError('Webhook body is not valid JSON');
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new WebhookPayloadError('Webhook body is not a JSON object');
  }

  const record = payload as Record<string, unknown>;
  if (record.event === 'test') return record as unknown as WebhookEvent;
  if (record.event !== 'change_detected') {
    throw new WebhookPayloadError(`Unknown webhook event: ${String(record.event)}`);
  }

  if (!Array.isArray(record.events)) {
    throw new WebhookPayloadError('Webhook "events" is not an array');
  }
  const events = record.events.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new WebhookPayloadError('Webhook event entry is not an object');
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.event_type !== 'string') {
      throw new WebhookPayloadError('Webhook event entry has no event_type string');
    }
    const eventType = normalizeEventType(entry.event_type);
    const metadata = typeof entry.metadata === 'object' && entry.metadata !== null && !Array.isArray(entry.metadata) ? entry.metadata : {};
    const next: Record<string, unknown> = { ...entry, event_type: eventType, metadata };
    if (eventType !== entry.event_type) next.original_event_type = entry.event_type;
    return next as unknown as WebhookChangeEvent;
  });

  return { ...(record as unknown as ChangeDetectedWebhook), events };
}
