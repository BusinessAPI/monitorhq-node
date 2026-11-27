import { createHmac } from 'node:crypto';
import vm from 'node:vm';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as root from '../src/index.js';
import {
  EVENT_TYPES,
  WebhookPayloadError,
  WebhookSignatureError,
  constructWebhookEvent,
  normalizeEventType,
  verifyWebhookSignature,
} from '../src/webhooks.js';

const SECRET = 'whsec_test_secret';
const T = 1790000000;
const NOW = T + 10;

const KAT_BODY = '{"event":"test","message":"This is a test delivery from MonitorHQ.","detected_at":"2026-10-27T20:20:14+00:00"}';
const KAT_SIG = '6ae13188f2ad199bde37e6920eefa40f770c08675edf38f87d9ed5e347f1c4c4';

function sign(body: string | Uint8Array, secret = SECRET, t = T): string {
  const mac = createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
  return `t=${t},v1=${mac}`;
}

describe('verifyWebhookSignature', () => {
  it('matches the known answer vector', async () => {
    expect(sign(KAT_BODY)).toBe(`t=${T},v1=${KAT_SIG}`);
    expect(await verifyWebhookSignature(KAT_BODY, `t=${T},v1=${KAT_SIG}`, SECRET, { now: NOW })).toBe(true);
  });

  it('accepts the PHP-style example from the integrations page', async () => {
    const header = `t=${T},v1=${KAT_SIG}`;
    const [, timestamp, hmac] = /^t=(\d+),v1=(.+)$/.exec(header)!;
    const expected = createHmac('sha256', SECRET).update(`${timestamp}.${KAT_BODY}`).digest('hex');
    expect(expected).toBe(hmac);
    expect(await verifyWebhookSignature(KAT_BODY, header, SECRET, { now: NOW })).toBe(true);
  });

  it('accepts bytes and a Date clock, and verifies non-ASCII bodies', async () => {
    const body = '{"entity_name":"CAFE ÉTÉ PTY LTD","emoji":"\u{1F680}"}';
    const bytes = new TextEncoder().encode(body);
    expect(await verifyWebhookSignature(bytes, sign(bytes), SECRET, { now: new Date((T + 1) * 1000) })).toBe(true);
    expect(await verifyWebhookSignature(body, sign(body), SECRET, { now: NOW })).toBe(true);
    expect(await verifyWebhookSignature(bytes.buffer as ArrayBuffer, sign(bytes), SECRET, { now: NOW })).toBe(true);
  });

  it('rejects a tampered body', async () => {
    expect(await verifyWebhookSignature(KAT_BODY.replace('test', 'tesT'), sign(KAT_BODY), SECRET, { now: NOW })).toBe(false);
    expect(await verifyWebhookSignature(`${KAT_BODY}\n`, sign(KAT_BODY), SECRET, { now: NOW })).toBe(false);
  });

  it('rejects a re-serialised body (whitespace changes the bytes)', async () => {
    const pretty = JSON.stringify(JSON.parse(KAT_BODY), null, 2);
    expect(await verifyWebhookSignature(pretty, sign(KAT_BODY), SECRET, { now: NOW })).toBe(false);
  });

  it('rejects the wrong secret and an empty secret', async () => {
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), 'other', { now: NOW })).toBe(false);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY, ''), '', { now: NOW })).toBe(false);
  });

  it('rejects a changed timestamp (it is part of the signed string)', async () => {
    const mac = KAT_SIG;
    expect(await verifyWebhookSignature(KAT_BODY, `t=${T + 1},v1=${mac}`, SECRET, { now: NOW })).toBe(false);
  });

  it('rejects an expired timestamp and a timestamp from the future', async () => {
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), SECRET, { now: T + 301 })).toBe(false);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), SECRET, { now: T + 300 })).toBe(true);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), SECRET, { now: T - 301 })).toBe(false);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), SECRET, { now: T - 300 })).toBe(true);
  });

  it('honours toleranceSeconds', async () => {
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), SECRET, { now: T + 61, toleranceSeconds: 60 })).toBe(false);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY), SECRET, { now: T + 3600, toleranceSeconds: 7200 })).toBe(true);
  });

  it('uses the real clock by default', async () => {
    const t = Math.floor(Date.now() / 1000);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY, SECRET, t), SECRET)).toBe(true);
    expect(await verifyWebhookSignature(KAT_BODY, sign(KAT_BODY, SECRET, t - 1000), SECRET)).toBe(false);
  });

  it('accepts a header with several v1 values when any one matches', async () => {
    const header = `t=${T},v1=${'0'.repeat(64)},v1=${KAT_SIG}`;
    expect(await verifyWebhookSignature(KAT_BODY, header, SECRET, { now: NOW })).toBe(true);
    expect(await verifyWebhookSignature(KAT_BODY, `t=${T},v1=${KAT_SIG},v1=${'0'.repeat(64)}`, SECRET, { now: NOW })).toBe(true);
    expect(await verifyWebhookSignature(KAT_BODY, `t=${T},v1=${'0'.repeat(64)},v1=${'f'.repeat(64)}`, SECRET, { now: NOW })).toBe(false);
  });

  it('accepts spaces around the parts and upper case hex', async () => {
    expect(await verifyWebhookSignature(KAT_BODY, `t=${T}, v1=${KAT_SIG.toUpperCase()}`, SECRET, { now: NOW })).toBe(true);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['whitespace', '   '],
    ['no timestamp', `v1=${KAT_SIG}`],
    ['no signature', `t=${T}`],
    ['no equals', 'garbage'],
    ['non numeric timestamp', `t=abc,v1=${KAT_SIG}`],
    ['negative timestamp', `t=-5,v1=${KAT_SIG}`],
    ['duplicate timestamps', `t=${T},t=${T},v1=${KAT_SIG}`],
    ['short signature', `t=${T},v1=abcd`],
    ['non hex signature', `t=${T},v1=${'z'.repeat(64)}`],
    ['only v0', `t=${T},v0=${KAT_SIG}`],
  ])('returns false for a %s header', async (_name, header) => {
    expect(await verifyWebhookSignature(KAT_BODY, header as string | null | undefined, SECRET, { now: NOW })).toBe(false);
  });

  it('returns false (does not throw) for an unusable body', async () => {
    for (const bad of [null, undefined, { event: 'test' }, 42, ['x']]) {
      expect(await verifyWebhookSignature(bad as unknown as string, sign('{}'), SECRET, { now: NOW })).toBe(false);
    }
  });

  it('accepts any ArrayBufferView and duck-typed buffers', async () => {
    const bytes = new TextEncoder().encode(KAT_BODY);
    const header = `t=${T},v1=${KAT_SIG}`;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(await verifyWebhookSignature(view, header, SECRET, { now: NOW })).toBe(true);
    expect(await verifyWebhookSignature(Buffer.from(KAT_BODY), header, SECRET, { now: NOW })).toBe(true);
    const padded = new Uint8Array(bytes.length + 4);
    padded.set(bytes, 2);
    expect(await verifyWebhookSignature(padded.subarray(2, 2 + bytes.length), header, SECRET, { now: NOW })).toBe(true);
    const other = vm.runInNewContext('new Uint8Array(arr)', { arr: Array.from(bytes) }) as Uint8Array;
    expect(other instanceof Uint8Array).toBe(false);
    expect(await verifyWebhookSignature(other, header, SECRET, { now: NOW })).toBe(true);
    const otherBuffer = vm.runInNewContext('new Uint8Array(arr).buffer', { arr: Array.from(bytes) }) as ArrayBuffer;
    expect(await verifyWebhookSignature(otherBuffer, header, SECRET, { now: NOW })).toBe(true);
  });

  it('returns false for an array header (a repeated HTTP header)', async () => {
    expect(await verifyWebhookSignature(KAT_BODY, [`t=${T},v1=${KAT_SIG}`], SECRET, { now: NOW })).toBe(false);
  });

  it('fails closed on bad tolerance or clock options', async () => {
    const header = `t=${T},v1=${KAT_SIG}`;
    for (const toleranceSeconds of [Number.NaN, Infinity, -1, '300' as unknown as number]) {
      await expect(verifyWebhookSignature(KAT_BODY, header, SECRET, { now: NOW, toleranceSeconds })).rejects.toBeInstanceOf(TypeError);
    }
    await expect(verifyWebhookSignature(KAT_BODY, header, SECRET, { now: Number.NaN })).rejects.toBeInstanceOf(TypeError);
    await expect(verifyWebhookSignature(KAT_BODY, header, SECRET, { now: new Date('nope') })).rejects.toBeInstanceOf(TypeError);
    await expect(verifyWebhookSignature(KAT_BODY, header, SECRET, { now: T + 100000, toleranceSeconds: Number.NaN })).rejects.toBeInstanceOf(TypeError);
    expect(await verifyWebhookSignature(KAT_BODY, header, SECRET, { now: NOW, toleranceSeconds: undefined })).toBe(true);
    expect(await verifyWebhookSignature(KAT_BODY, header, SECRET, { now: T, toleranceSeconds: 0 })).toBe(true);
    expect(await verifyWebhookSignature(KAT_BODY, header, SECRET, { now: T + 1, toleranceSeconds: 0 })).toBe(false);
  });
});

describe('constructWebhookEvent', () => {
  const changePayload = {
    event: 'change_detected',
    uuid: '123e4567-e89b-12d3-a456-426614174000',
    entity_name: 'EXAMPLE PTY LTD',
    acn: '005443292',
    abn: '80005443292',
    entity_state: { entity_type: 'APTY', acn_status: 'REGD', abn_status: 'Active', gst_registered: true, gst_date: '2000-07-01', business_names: [], is_terminal: false },
    events: [
      {
        history_id: 1042,
        title: 'Status changed: Credit licence',
        description: 'x',
        event_type: 'register_status_change',
        effective_date: '2026-10-28T00:00:00.000000Z',
        source: 'register',
        initial: false,
        metadata: { register: 'credit_licence', status: 'Suspended', old_status: 'Approved' },
      },
      { history_id: 1043, title: 't', description: 'd', event_type: 'brand_new_type', effective_date: null, source: 'asic', initial: false, metadata: [] },
    ],
    detected_at: '2026-10-27T20:20:14+00:00',
    delivery_id: 5531,
  };

  it('returns a typed change_detected event and maps unknown event types to other_change', async () => {
    const body = JSON.stringify(changePayload);
    const event = await constructWebhookEvent(body, sign(body), SECRET, { now: NOW });
    expect(event.event).toBe('change_detected');
    if (event.event !== 'change_detected') throw new Error('unreachable');
    expect(event.delivery_id).toBe(5531);
    const [first, second] = event.events;
    expect(first!.event_type).toBe('register_status_change');
    if (first!.event_type === 'register_status_change') {
      expect(first!.metadata.old_status).toBe('Approved');
    }
    expect(second!.event_type).toBe('other_change');
    expect((second as unknown as { original_event_type: string }).original_event_type).toBe('brand_new_type');
    expect(second!.metadata).toEqual({});
  });

  it('returns a test event', async () => {
    const event = await constructWebhookEvent(KAT_BODY, sign(KAT_BODY), SECRET, { now: NOW });
    expect(event.event).toBe('test');
  });

  it('throws WebhookSignatureError on a bad signature, before parsing', async () => {
    await expect(constructWebhookEvent(KAT_BODY, sign(KAT_BODY, 'wrong'), SECRET, { now: NOW })).rejects.toBeInstanceOf(WebhookSignatureError);
    await expect(constructWebhookEvent(KAT_BODY, undefined, SECRET)).rejects.toBeInstanceOf(WebhookSignatureError);
  });

  it('throws WebhookPayloadError for a signed body that is not a known payload', async () => {
    for (const body of ['not json', '[]', '"x"', '{"event":"something_else"}']) {
      await expect(constructWebhookEvent(body, sign(body), SECRET, { now: NOW })).rejects.toBeInstanceOf(WebhookPayloadError);
    }
  });

  it('turns malformed events shapes into WebhookPayloadError', async () => {
    const base = { event: 'change_detected', uuid: 'u', entity_name: 'n', acn: null, abn: null, entity_state: {}, detected_at: 'x', delivery_id: 1 };
    const bad = [
      { ...base, events: [null] },
      { ...base, events: ['x'] },
      { ...base, events: [[]] },
      { ...base, events: [{ history_id: 1 }] },
      { ...base, events: [{ event_type: 5 }] },
      { ...base, events: 'nope' },
      { ...base, events: {} },
      { ...base },
    ];
    for (const payload of bad) {
      const body = JSON.stringify(payload);
      await expect(constructWebhookEvent(body, sign(body), SECRET, { now: NOW })).rejects.toBeInstanceOf(WebhookPayloadError);
    }
    const ok = JSON.stringify({ ...base, events: [] });
    expect((await constructWebhookEvent(ok, sign(ok), SECRET, { now: NOW })).event).toBe('change_detected');
  });

  it('is exported from the root as well', () => {
    expect(root.constructWebhookEvent).toBe(constructWebhookEvent);
    expect(root.verifyWebhookSignature).toBe(verifyWebhookSignature);
  });
});

describe('shared vectors', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const local = join(dir, 'fixtures', 'webhook-vectors.json');
  const php = join(dir, '..', '..', 'php', 'tests', 'fixtures', 'webhook-vectors.json');

  interface Vector { name: string; secret: string; body: string; header: string; now: number; tolerance: number; expected: boolean }
  const run = (file: string) => {
    const cases = (JSON.parse(readFileSync(file, 'utf8')) as { cases: Vector[] }).cases;
    expect(cases.length).toBeGreaterThan(10);
    return cases;
  };

  it('verifies every vector in the packaged fixture', async () => {
    for (const c of run(local)) {
      expect(await verifyWebhookSignature(c.body, c.header, c.secret, { now: c.now, toleranceSeconds: c.tolerance }), c.name).toBe(c.expected);
    }
  });

  it.skipIf(!existsSync(php))('verifies every vector in the PHP SDK fixture', async () => {
    for (const c of run(php)) {
      expect(await verifyWebhookSignature(c.body, c.header, c.secret, { now: c.now, toleranceSeconds: c.tolerance }), c.name).toBe(c.expected);
    }
  });

  it.skipIf(!existsSync(php))('keeps the two fixture copies byte-identical', () => {
    expect(readFileSync(local).equals(readFileSync(php))).toBe(true);
  });
});

describe('event types', () => {
  it('lists all 25 documented types', () => {
    expect(EVENT_TYPES).toHaveLength(25);
    expect(new Set(EVENT_TYPES).size).toBe(25);
  });

  it('maps unknown types to other_change and keeps known ones', () => {
    expect(normalizeEventType('trade_mark_filed')).toBe('trade_mark_filed');
    expect(normalizeEventType('something_new')).toBe('other_change');
    expect(normalizeEventType(undefined)).toBe('other_change');
    expect(normalizeEventType(42)).toBe('other_change');
  });
});
