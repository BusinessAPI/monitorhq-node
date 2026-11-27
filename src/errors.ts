export interface ErrorInit {
  status?: number;
  body?: unknown;
  code?: string;
  requestId?: string;
  cause?: unknown;
}

export class MonitorHQError extends Error {
  readonly status: number | undefined;
  readonly body: unknown;
  readonly code: string | undefined;
  readonly requestId: string | undefined;

  constructor(message: string, init: ErrorInit = {}) {
    super(message);
    this.name = 'MonitorHQError';
    this.status = init.status;
    this.body = init.body;
    this.code = init.code;
    this.requestId = init.requestId;
    if (init.cause !== undefined) {
      (this as { cause?: unknown }).cause = init.cause;
    }
  }
}

export class AuthenticationError extends MonitorHQError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'AuthenticationError';
  }
}

export class PermissionError extends MonitorHQError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'PermissionError';
  }
}

export class NotFoundError extends MonitorHQError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends MonitorHQError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'ConflictError';
  }
}

export class ValidationError extends MonitorHQError {
  readonly fieldErrors: Record<string, string[]>;

  constructor(message: string, init: ErrorInit & { fieldErrors?: Record<string, string[]> } = {}) {
    super(message, init);
    this.name = 'ValidationError';
    this.fieldErrors = init.fieldErrors ?? {};
  }
}

export class AlreadyMonitoredError extends ValidationError {
  readonly uuid: string | undefined;

  constructor(message: string, init: ErrorInit & { uuid?: string } = {}) {
    super(message, init);
    this.name = 'AlreadyMonitoredError';
    this.uuid = init.uuid;
  }
}

export class CapacityExceededError extends ValidationError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'CapacityExceededError';
  }
}

export class RateLimitError extends MonitorHQError {
  readonly retryAfterSeconds: number | null;

  constructor(message: string, init: ErrorInit & { retryAfterSeconds?: number | null } = {}) {
    super(message, init);
    this.name = 'RateLimitError';
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }
}

export class ServerError extends MonitorHQError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'ServerError';
  }
}

export class ConnectionError extends MonitorHQError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'ConnectionError';
  }
}

export class TimeoutError extends ConnectionError {
  constructor(message: string, init: ErrorInit = {}) {
    super(message, init);
    this.name = 'TimeoutError';
  }
}

export class WebhookSignatureError extends MonitorHQError {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookSignatureError';
  }
}

export class WebhookPayloadError extends MonitorHQError {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookPayloadError';
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function fieldErrorsFrom(body: Record<string, unknown>): Record<string, string[]> {
  const raw = body.errors;
  const out: Record<string, string[]> = {};
  if (Array.isArray(raw)) {
    // POST /identifier/check returns a flat list of messages rather than a field map.
    out.identifier = raw.filter((m): m is string => typeof m === 'string');
    return out;
  }
  for (const [field, messages] of Object.entries(asRecord(raw))) {
    out[field] = Array.isArray(messages) ? messages.filter((m): m is string => typeof m === 'string') : [String(messages)];
  }
  return out;
}

export function errorFromResponse(
  status: number,
  body: unknown,
  requestId: string | undefined,
  retryAfterSeconds: number | null,
): MonitorHQError {
  const record = asRecord(body);
  const message = typeof record.message === 'string' && record.message !== '' ? record.message : `MonitorHQ API returned HTTP ${status}`;
  const code = typeof record.code === 'string' ? record.code : undefined;
  const init: ErrorInit = { status, body, requestId, ...(code !== undefined ? { code } : {}) };

  if (status === 401) return new AuthenticationError(message, init);
  if (status === 403) return new PermissionError(message, init);
  if (status === 404) return new NotFoundError(message, init);
  if (status === 409) return new ConflictError(message, init);
  if (status === 422) {
    if (code === 'already_monitored') {
      return new AlreadyMonitoredError(message, { ...init, ...(typeof record.uuid === 'string' ? { uuid: record.uuid } : {}) });
    }
    if (code === 'capacity_exceeded') return new CapacityExceededError(message, init);
    return new ValidationError(message, { ...init, fieldErrors: fieldErrorsFrom(record) });
  }
  if (status === 429) return new RateLimitError(message, { ...init, retryAfterSeconds });
  if (status >= 500) return new ServerError(message, init);
  return new MonitorHQError(message, init);
}
