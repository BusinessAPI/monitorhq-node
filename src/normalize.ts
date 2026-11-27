import { normalizeEventType } from './event-types.js';
import type { Address, HistoryItem, MonitoringDetail } from './types.js';

export function unwrapData<T>(body: unknown): T {
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    const inner = (body as { data?: unknown }).data;
    if (typeof inner === 'object' && inner !== null) return inner as T;
  }
  return body as T;
}

export function asObject<T extends Record<string, unknown>>(value: unknown): T {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as T;
  }
  return {} as T;
}

export function normalizeHistoryItem(item: HistoryItem): HistoryItem {
  return { ...item, metadata: asObject(item.metadata) };
}

export function normalizeDetail(detail: MonitoringDetail): MonitoringDetail {
  const details = detail.entity_details;
  return {
    ...detail,
    entity_details: details
      ? {
          ...details,
          primary_address: asObject<Address>(details.primary_address),
          secondary_address: asObject<Address>(details.secondary_address),
        }
      : details,
    recent_history: Array.isArray(detail.recent_history) ? detail.recent_history.map(normalizeHistoryItem) : [],
  };
}

export { normalizeEventType };
