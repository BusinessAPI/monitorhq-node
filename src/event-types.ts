export const EVENT_TYPES = [
  'company_registration',
  'abn_registration',
  'gst_registration',
  'document_lodged',
  'name_change',
  'former_name_period',
  'business_name_added',
  'business_name_removed',
  'status_change',
  'type_change',
  'address_change',
  'date_change',
  'review_date_change',
  'other_change',
  'ppsr_registration',
  'insolvency_notice',
  'trade_mark_filed',
  'trade_mark_status_change',
  'trade_mark_owner_change',
  'trade_mark_renewal_due',
  'trade_mark_renewed',
  'register_added',
  'register_status_change',
  'register_removed',
  'register_conditions_change',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export type TradeMarkEventType = Extract<EventType, `trade_mark_${string}`>;
export type RegisterEventType = Extract<EventType, `register_${string}`>;

export type HistorySource = 'asic' | 'abr' | 'insolvency' | 'ppsr' | 'trademark' | 'register';

const KNOWN = new Set<string>(EVENT_TYPES);

export function isKnownEventType(value: unknown): value is EventType {
  return typeof value === 'string' && KNOWN.has(value);
}

export function normalizeEventType(value: unknown): EventType {
  return isKnownEventType(value) ? value : 'other_change';
}
