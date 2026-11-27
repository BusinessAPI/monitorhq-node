import { describe, expect, it } from 'vitest';
import {
  AlreadyMonitoredError,
  AuthenticationError,
  CapacityExceededError,
  ConflictError,
  ConnectionError,
  MonitorHQError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  ServerError,
  TimeoutError,
  ValidationError,
} from '../src/index.js';
import { UUID, client, json, mockFetch } from './helpers.js';

async function failWith(response: Response | Error, call = (c: ReturnType<typeof client>) => c.monitorings.get(UUID)) {
  const m = mockFetch(response);
  try {
    await call(client(m, { maxRetries: 0 }));
  } catch (error) {
    return error as MonitorHQError;
  }
  throw new Error('expected a rejection');
}

describe('error mapping', () => {
  it('401', async () => {
    const e = await failWith(json({ message: 'Unauthenticated.' }, 401, { 'X-Request-Id': 'req_1' }));
    expect(e).toBeInstanceOf(AuthenticationError);
    expect(e).toMatchObject({ status: 401, message: 'Unauthenticated.', requestId: 'req_1', body: { message: 'Unauthenticated.' } });
  });

  it('403', async () => {
    const e = await failWith(json({ message: 'API access is not enabled for this subscription' }, 403));
    expect(e).toBeInstanceOf(PermissionError);
    expect(e.status).toBe(403);
  });

  it('404 keeps the code', async () => {
    const e = await failWith(json({ message: 'Monitoring not found', code: 'monitoring_not_found' }, 404));
    expect(e).toBeInstanceOf(NotFoundError);
    expect(e.code).toBe('monitoring_not_found');
  });

  it('409', async () => {
    expect(await failWith(json({ message: 'x', code: 'monitoring_stopped' }, 409))).toBeInstanceOf(ConflictError);
  });

  it('422 validation with field errors', async () => {
    const e = (await failWith(json({ message: 'Risk level must be high, standard, or low.', errors: { risk_level: ['Risk level must be high, standard, or low.'] } }, 422))) as ValidationError;
    expect(e).toBeInstanceOf(ValidationError);
    expect(e).not.toBeInstanceOf(AlreadyMonitoredError);
    expect(e.fieldErrors).toEqual({ risk_level: ['Risk level must be high, standard, or low.'] });
  });

  it('422 already_monitored exposes uuid and is also a ValidationError', async () => {
    const e = (await failWith(json({ message: 'dup', code: 'already_monitored', uuid: UUID }, 422))) as AlreadyMonitoredError;
    expect(e).toBeInstanceOf(AlreadyMonitoredError);
    expect(e).toBeInstanceOf(ValidationError);
    expect(e.uuid).toBe(UUID);
    expect(e.code).toBe('already_monitored');
  });

  it('422 capacity_exceeded', async () => {
    const e = await failWith(json({ message: 'full', code: 'capacity_exceeded' }, 422));
    expect(e).toBeInstanceOf(CapacityExceededError);
  });

  it('422 with the flat error list used by identifier/check', async () => {
    const e = (await failWith(json({ message: 'Required', errors: { identifier: ['The identifier field is required.'] } }, 422))) as ValidationError;
    expect(e.fieldErrors.identifier).toEqual(['The identifier field is required.']);
  });

  it('429 reads Retry-After seconds', async () => {
    const e = (await failWith(json({ message: 'Too Many Attempts.' }, 429, { 'Retry-After': '42' }))) as RateLimitError;
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.retryAfterSeconds).toBe(42);
  });

  it('429 without Retry-After', async () => {
    const e = (await failWith(json({ message: 'Too Many Attempts.' }, 429))) as RateLimitError;
    expect(e.retryAfterSeconds).toBeNull();
  });

  it('5xx, including a non-JSON body', async () => {
    const e = await failWith(new Response('<html>Bad gateway</html>', { status: 502 }));
    expect(e).toBeInstanceOf(ServerError);
    expect(e.status).toBe(502);
    expect(e.body).toBe('<html>Bad gateway</html>');
    expect(e.message).toBe('MonitorHQ API returned HTTP 502');
  });

  it('other 4xx fall back to the base class', async () => {
    const e = await failWith(json({ message: 'teapot' }, 418));
    expect(e).toBeInstanceOf(MonitorHQError);
    expect(e.constructor).toBe(MonitorHQError);
  });

  it('network failure', async () => {
    const e = await failWith(new TypeError('fetch failed'));
    expect(e).toBeInstanceOf(ConnectionError);
    expect(e).not.toBeInstanceOf(TimeoutError);
  });

  it('invalid JSON on a 200', async () => {
    const e = await failWith(new Response('not json', { status: 200 }));
    expect(e).toBeInstanceOf(MonitorHQError);
    expect(e.message).toMatch(/not valid JSON/);
  });

  it('never puts the API key in an error message', async () => {
    const e = await failWith(new TypeError('fetch failed'));
    expect(JSON.stringify([e.message, e.body])).not.toContain('mhq_xxx_test_token');
  });
});
