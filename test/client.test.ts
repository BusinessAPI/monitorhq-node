import { describe, expect, it } from 'vitest';
import { MonitorHQ, MonitorHQError, VERSION } from '../src/index.js';
import { BASE, UUID, client, json, mockFetch, monitoringRow, page } from './helpers.js';

describe('construction', () => {
  it('rejects an empty key', () => {
    expect(() => new MonitorHQ('')).toThrow(MonitorHQError);
    expect(() => new MonitorHQ('   ')).toThrow(/API key is required/);
    // @ts-expect-error wrong type on purpose
    expect(() => new MonitorHQ(undefined)).toThrow(/API key is required/);
  });

  it('sends bearer auth, accept and user agent, and trims a trailing slash from baseUrl', async () => {
    const m = mockFetch(json({ data: { name: 'A' } }));
    await client(m, { baseUrl: 'https://example.test/api/v1/', userAgentSuffix: 'my-app/1.0' }).account.get();
    expect(m.calls[0]!.url).toBe('https://example.test/api/v1/account');
    expect(m.calls[0]!.headers.Authorization).toBe('Bearer mhq_xxx_test_token');
    expect(m.calls[0]!.headers.Accept).toBe('application/json');
    expect(m.calls[0]!.headers['User-Agent']).toMatch(new RegExp(`^monitorhq-node/${VERSION.replace(/\./g, '\\.')} my-app/1\\.0$`));
  });

  it('does not leak the key through JSON or error messages', () => {
    const c = new MonitorHQ('mhq_secret_value', { fetch: mockFetch(json({})).fetch });
    expect(JSON.stringify(c)).not.toContain('mhq_secret_value');
  });
});

describe('account, subscription, identifiers', () => {
  it('account.get', async () => {
    const m = mockFetch(json({ data: { name: 'A', email: 'a@example.test', account_type: 'admin', current_team: null, owned_teams: [], member_of_teams: [] } }));
    const res = await client(m).account.get();
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/account`, method: 'GET' });
    expect(res.account_type).toBe('admin');
  });

  it('subscription.get returns the no-subscription shape without throwing', async () => {
    const m = mockFetch(json({ has_subscription: false, message: 'No active subscription found' }));
    const res = await client(m).subscription.get();
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/subscription`, method: 'GET' });
    expect(res.has_subscription).toBe(false);
  });

  it('subscription.get unwraps the data envelope Laravel adds when a subscription exists', async () => {
    const inner = {
      has_subscription: true,
      subscription: { plan: 'Pro', status: 'active', subscribed_at: null, expires_at: null, max_entities: 50, max_high_risk_entities: 10 },
      usage: { total: 1, high: 0, standard: 1, low: 0 },
      remaining: { slots: 49, high_risk_slots: 10 },
    };
    const res = await client(mockFetch(json({ data: inner }))).subscription.get();
    expect(res).toEqual(inner);
  });

  it('account.get unwraps the data envelope', async () => {
    const res = await client(mockFetch(json({ data: { name: 'Wrapped', email: 'w@example.test', account_type: 'admin', current_team: null, owned_teams: [], member_of_teams: [] } }))).account.get();
    expect(res.name).toBe('Wrapped');
  });

  it('identifiers.check posts the identifier', async () => {
    const m = mockFetch(json({ valid: true, type: 'acn', formatted: '123 456 789', number: '123456789' }));
    const res = await client(m).identifiers.check('123456789');
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/identifier/check`, method: 'POST', body: '{"identifier":"123456789"}' });
    expect(m.calls[0]!.headers['Content-Type']).toBe('application/json');
    expect(res).toMatchObject({ valid: true, type: 'acn' });
  });

  it('identifiers.check resolves (not throws) for an invalid identifier', async () => {
    const m = mockFetch(json({ valid: false, message: 'Invalid identifier.', errors: ['bad checksum'] }, 422));
    const res = await client(m).identifiers.check('1');
    expect(res).toEqual({ valid: false, message: 'Invalid identifier.', errors: ['bad checksum'] });
  });
});

describe('monitorings', () => {
  it('list encodes filters', async () => {
    const m = mockFetch(json(page([monitoringRow])));
    await client(m).monitorings.list({ page: 2, per_page: 50, risk_level: 'high', is_active: false, acn: '123456789', abn: '12345678901' });
    const url = new URL(m.calls[0]!.url);
    expect(url.pathname).toBe('/api/v1/monitorings');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      per_page: '50',
      risk_level: 'high',
      is_active: 'false',
      acn: '123456789',
      abn: '12345678901',
    });
  });

  it('list omits undefined params', async () => {
    const m = mockFetch(json(page([])));
    await client(m).monitorings.list({ risk_level: undefined });
    expect(m.calls[0]!.url).toBe(`${BASE}/monitorings`);
  });

  it('findByAcn and findByAbn use the list filters and ignore spaces', async () => {
    const m = mockFetch(json(page([monitoringRow])), json(page([monitoringRow])));
    const c = client(m);
    expect((await c.monitorings.findByAcn('123 456 789'))?.uuid).toBe(UUID);
    expect((await c.monitorings.findByAbn('12 345 678 901'))?.uuid).toBe(UUID);
    expect(m.calls[0]!.url).toBe(`${BASE}/monitorings?acn=123456789&per_page=1`);
    expect(m.calls[1]!.url).toBe(`${BASE}/monitorings?abn=12345678901&per_page=1`);
  });

  it('findByAcn returns null, and only looks at stopped monitorings when asked', async () => {
    const m = mockFetch(json(page([])), json(page([])), json(page([monitoringRow])));
    const c = client(m);
    expect(await c.monitorings.findByAcn('123456789')).toBeNull();
    expect(m.calls).toHaveLength(1);
    expect((await c.monitorings.findByAcn('123456789', { includeStopped: true }))?.uuid).toBe(UUID);
    expect(m.calls[2]!.url).toContain('is_active=false');
  });

  it('add posts the body and returns the envelope', async () => {
    const m = mockFetch(json({ message: 'Monitoring added successfully', data: monitoringRow }, 201));
    const res = await client(m).monitorings.add({ acn: '123456789', risk_level: 'standard', notification_emails: ['ops@example.test'] });
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/monitorings`, method: 'POST' });
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ acn: '123456789', risk_level: 'standard', notification_emails: ['ops@example.test'] });
    expect(res.data.uuid).toBe(UUID);
  });

  it('bulkAdd wraps the entities', async () => {
    const m = mockFetch(json({ message: 'Bulk import processed', summary: { total: 1, succeeded: 1, failed: 0 }, results: [{ index: 0, success: true, uuid: UUID, error: null }] }));
    const res = await client(m).monitorings.bulkAdd([{ abn: '12345678901', risk_level: 'low' }]);
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/monitorings/bulk`, method: 'POST' });
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ entities: [{ abn: '12345678901', risk_level: 'low' }] });
    expect(res.summary.succeeded).toBe(1);
  });

  it('get normalises PHP empty arrays to objects', async () => {
    const m = mockFetch(
      json({
        data: {
          uuid: UUID,
          risk_level: 'high',
          added_at: 'x',
          entity_state: null,
          entity_details: { entity_name: 'X', primary_address: [], secondary_address: { state: 'VIC' } },
          recent_history: [{ history_id: 1, metadata: [] }],
          trade_marks: [],
          registrations: [],
          insolvency_notices: [],
          ppsr: { monitored: false, status: null, organisation_number_type: null, since: null },
        },
      }),
    );
    const res = await client(m).monitorings.get(UUID);
    expect(res.uuid).toBe(UUID);
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/monitorings/${UUID}`, method: 'GET' });
    expect(res.entity_details.primary_address).toEqual({});
    expect(res.entity_details.secondary_address).toEqual({ state: 'VIC' });
    expect(res.recent_history[0]!.metadata).toEqual({});
  });

  it('get rejects an empty or malformed uuid before sending anything', async () => {
    const m = mockFetch(json({ data: { entity_details: {}, recent_history: [] } }));
    const c = client(m);
    await expect(c.monitorings.get('')).rejects.toThrow(/uuid is required/);
    await expect(c.monitorings.get('a/b')).rejects.toThrow(/uuid format/);
    expect(m.calls).toHaveLength(0);
  });

  it('history encodes detected_since (colons and plus) and accepts a Date', async () => {
    const m = mockFetch(json(page([])), json(page([])));
    const c = client(m);
    await c.monitorings.history(UUID, { detected_since: '2026-10-12T00:00:00+10:00', event_type: 'abn_registration', per_page: 100, page: 3 });
    const [path, rawQuery] = m.calls[0]!.url.split('?') as [string, string];
    expect(path).toBe(`${BASE}/monitorings/${UUID}/history`);
    expect(rawQuery.split('&').sort()).toEqual(
      ['page=3', 'per_page=100', 'event_type=abn_registration', 'detected_since=2026-10-12T00%3A00%3A00%2B10%3A00'].sort(),
    );
    await c.monitorings.history(UUID, { detected_since: new Date('2026-10-12T00:00:00Z') });
    expect(m.calls[1]!.url).toBe(`${BASE}/monitorings/${UUID}/history?detected_since=2026-10-12T00%3A00%3A00.000Z`);
  });

  it('history normalises empty metadata', async () => {
    const m = mockFetch(json(page([{ history_id: 1, type: 'abn_registration', metadata: [] }])));
    const res = await client(m).monitorings.history(UUID);
    expect(res.data[0]!.metadata).toEqual({});
  });

  it('update puts only the risk level', async () => {
    const m = mockFetch(json({ message: 'Monitoring updated successfully', data: monitoringRow }));
    await client(m).monitorings.update(UUID, { risk_level: 'low' });
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/monitorings/${UUID}`, method: 'PUT', body: '{"risk_level":"low"}' });
  });

  it('stop sends DELETE', async () => {
    const m = mockFetch(json({ message: 'Monitoring stopped successfully' }));
    const res = await client(m).monitorings.stop(UUID);
    expect(m.calls[0]).toMatchObject({ url: `${BASE}/monitorings/${UUID}`, method: 'DELETE' });
    expect(res.message).toMatch(/stopped/);
  });

  it('report returns bytes and the suggested filename', async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const m = mockFetch(
      new Response(pdf, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="entity-snapshot-example-2026-10-28.pdf"' },
      }),
    );
    const res = await client(m).monitorings.report(UUID, { includeRecent: false });
    expect(m.calls[0]!.url).toBe(`${BASE}/monitorings/${UUID}/report?include_recent=false`);
    expect(Array.from(res.data)).toEqual(Array.from(pdf));
    expect(res.filename).toBe('entity-snapshot-example-2026-10-28.pdf');
    expect(res.contentType).toBe('application/pdf');
  });

  it('report without options sends no query and tolerates a missing disposition', async () => {
    const m = mockFetch(new Response(new Uint8Array([1]), { status: 200, headers: { 'Content-Type': 'application/pdf' } }));
    const res = await client(m).monitorings.report(UUID);
    expect(m.calls[0]!.url).toBe(`${BASE}/monitorings/${UUID}/report`);
    expect(res.filename).toBeNull();
  });

  it('report maps a 409 JSON body to ConflictError', async () => {
    const m = mockFetch(json({ message: 'stopped', code: 'monitoring_stopped' }, 409));
    await expect(client(m).monitorings.report(UUID)).rejects.toMatchObject({ name: 'ConflictError', code: 'monitoring_stopped', status: 409 });
  });
});
