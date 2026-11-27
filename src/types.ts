import type { EventType, HistorySource, RegisterEventType, TradeMarkEventType } from './event-types.js';

export type RiskLevel = 'high' | 'standard' | 'low';

/** Simple pagination: no total, keep going while `links.next` is set. */
export interface Page<T> {
  data: T[];
  links: {
    first: string | null;
    last: string | null;
    prev: string | null;
    next: string | null;
  };
  meta: {
    current_page: number;
    current_page_url?: string;
    from: number | null;
    path: string;
    per_page: number;
    to: number | null;
  };
}

export type AccountType = 'admin' | 'client' | 'team_member';

export interface Team {
  name: string;
  personal_team: boolean;
  is_parent_team: boolean;
}

export interface TeamMembership {
  id: number;
  name: string;
  role: string | null;
}

export interface Account {
  name: string;
  email: string;
  account_type: AccountType;
  current_team: Team | null;
  owned_teams: Team[];
  member_of_teams: TeamMembership[];
}

export interface SubscriptionDetails {
  plan: string;
  status: string;
  subscribed_at: string | null;
  expires_at: string | null;
  max_entities: number;
  max_high_risk_entities: number;
}

export type SubscriptionStatus =
  | {
      has_subscription: true;
      subscription: SubscriptionDetails;
      usage: { total: number; high: number; standard: number; low: number };
      remaining: { slots: number; high_risk_slots: number };
    }
  | { has_subscription: false; message: string };

export type IdentifierCheckResult =
  | { valid: true; type: 'acn' | 'abn'; formatted: string; number: string }
  | { valid: false; message: string; errors: string[] };

export interface EntityState {
  entity_type: string | null;
  acn_status: string | null;
  abn_status: string | null;
  gst_registered: boolean | null;
  gst_date: string | null;
  business_names: string[];
  is_terminal: boolean;
}

export interface CheckState {
  last_checked_at: string | null;
  consecutive_failures: number | null;
  acn_last_checked_at: string | null;
  abn_last_checked_at: string | null;
  acn_consecutive_failures: number | null;
  abn_consecutive_failures: number | null;
  entity_state: EntityState | null;
}

export interface Monitoring extends CheckState {
  uuid: string;
  entity_name: string;
  entity_type: string | null;
  acn: string | null;
  abn: string | null;
  risk_level: RiskLevel;
  added_at: string;
}

export interface Address {
  type?: string;
  state?: string;
  locality?: string;
  postCode?: string;
  addressLine?: string;
  [key: string]: unknown;
}

export interface EntityDetails {
  entity_name: string;
  entity_type: string | null;
  acn: string | null;
  abn: string | null;
  state: string | null;
  acn_status: string | null;
  acn_registration_date: string | null;
  acn_review_date: string | null;
  abn_status: string | null;
  abn_registration_date: string | null;
  gst_date: string | null;
  primary_address: Address;
  secondary_address: Address;
  business_names: unknown[];
  former_names: unknown[];
}

export interface TradeMark {
  number: string;
  words: string | null;
  kind: string | null;
  status: string;
  status_group: string | null;
  filing_date: string | null;
  registered_from_date: string | null;
  renewal_due_date: string | null;
  lapsed_date: string | null;
  classes: string[];
  url: string | null;
}

export type RegisterKind = 'afs_licence' | 'afs_representative' | 'credit_licence' | 'credit_representative' | 'acnc_charity';

export interface Registration {
  register: RegisterKind;
  register_label: string;
  status: string | null;
  status_label: string;
  is_current: boolean;
  licensee_number: string | null;
  holder_name: string | null;
  started_at: string | null;
  ended_at: string | null;
  no_longer_listed_at: string | null;
  last_seen_at: string | null;
  source_url: string | null;
}

export interface InsolvencyNotice {
  notice_date: string | null;
  title: string | null;
  status: string | null;
  appointment_date: string | null;
  url: string | null;
}

export interface PpsrStatus {
  monitored: boolean;
  status: 'pending' | 'active' | 'cancelled' | 'failed' | null;
  organisation_number_type: string | null;
  since: string | null;
}

export interface HistoryItem {
  history_id: number;
  type: EventType | (string & {});
  source: HistorySource | (string & {});
  initial: boolean;
  effective_date: string | null;
  detected_at: string | null;
  title: string;
  description: string | null;
  metadata: Record<string, unknown>;
}

export interface MonitoringDetail extends CheckState {
  uuid: string;
  risk_level: RiskLevel;
  added_at: string;
  entity_details: EntityDetails;
  trade_marks: TradeMark[] | null;
  trade_marks_synced_at: string | null;
  registrations: Registration[] | null;
  registrations_updated_at: string | null;
  insolvency_notices: InsolvencyNotice[] | null;
  ppsr: PpsrStatus | null;
  recent_history: HistoryItem[];
}

export interface MonitoringMutationResult {
  message: string;
  data: Monitoring;
}

export interface MessageResult {
  message: string;
}

export interface BulkAddResultRow {
  index: number;
  success: boolean;
  uuid: string | null;
  error: string | null;
}

export interface BulkAddResult {
  message: string;
  summary: { total: number; succeeded: number; failed: number };
  results: BulkAddResultRow[];
}

export interface ListMonitoringsParams {
  page?: number;
  per_page?: number;
  risk_level?: RiskLevel;
  is_active?: boolean;
  acn?: string;
  abn?: string;
}

export interface HistoryParams {
  page?: number;
  per_page?: number;
  event_type?: EventType | (string & {});
  detected_since?: Date | string;
}

export type AddMonitoringParams = (
  | { acn: string; abn?: string }
  | { abn: string; acn?: string }
) & {
  risk_level: RiskLevel;
  notification_emails?: string[];
};

export type BulkEntity = (
  | { acn: string; abn?: string }
  | { abn: string; acn?: string }
) & {
  risk_level: RiskLevel;
};

export interface ReportOptions {
  includeRecent?: boolean;
}

export interface Report {
  data: Uint8Array;
  filename: string | null;
  contentType: string;
}

export interface TradeMarkEventMetadata {
  trade_mark_number?: string;
  trade_mark_words?: string | null;
  status?: string;
  old_status?: string;
  new_status?: string;
  classes?: string[];
  renewal_due_date?: string | null;
  old_renewal_due_date?: string | null;
  url?: string;
  [key: string]: unknown;
}

export interface RegisterEventMetadata {
  register?: RegisterKind;
  register_label?: string;
  reference?: string;
  licensee_number?: string;
  holder_name?: string;
  status?: string;
  old_status?: string;
  register_event_id?: number;
  source_url?: string;
  [key: string]: unknown;
}

interface WebhookEventBase {
  history_id: number;
  title: string;
  description: string | null;
  effective_date: string | null;
  source: HistorySource | (string & {});
  initial: boolean;
}

export interface TradeMarkWebhookEvent extends WebhookEventBase {
  event_type: TradeMarkEventType;
  metadata: TradeMarkEventMetadata;
}

export interface RegisterWebhookEvent extends WebhookEventBase {
  event_type: RegisterEventType;
  metadata: RegisterEventMetadata;
}

export interface GenericWebhookEvent extends WebhookEventBase {
  event_type: Exclude<EventType, TradeMarkEventType | RegisterEventType>;
  metadata: Record<string, unknown>;
}

export type WebhookChangeEvent = TradeMarkWebhookEvent | RegisterWebhookEvent | GenericWebhookEvent;

export interface ChangeDetectedWebhook {
  event: 'change_detected';
  uuid: string;
  entity_name: string;
  acn: string | null;
  abn: string | null;
  entity_state: EntityState;
  events: WebhookChangeEvent[];
  detected_at: string;
  delivery_id: number;
}

export interface TestWebhook {
  event: 'test';
  message?: string;
  detected_at: string;
}

export type WebhookEvent = ChangeDetectedWebhook | TestWebhook;
