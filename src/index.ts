export { MonitorHQ, DEFAULT_BASE_URL } from './client.js';
export type { MonitorHQOptions } from './client.js';
export type { FetchLike } from './http.js';
export { VERSION } from './version.js';

export {
  MonitorHQError,
  AuthenticationError,
  PermissionError,
  NotFoundError,
  ConflictError,
  ValidationError,
  AlreadyMonitoredError,
  CapacityExceededError,
  RateLimitError,
  ServerError,
  ConnectionError,
  TimeoutError,
  WebhookSignatureError,
  WebhookPayloadError,
} from './errors.js';

export { EVENT_TYPES, isKnownEventType, normalizeEventType } from './event-types.js';
export type { EventType, HistorySource, RegisterEventType, TradeMarkEventType } from './event-types.js';

export { verifyWebhookSignature, constructWebhookEvent, SIGNATURE_HEADER } from './webhooks.js';
export type { VerifyOptions, RawBody } from './webhooks.js';

export type * from './types.js';
