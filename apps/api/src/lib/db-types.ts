import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely table types, keyed by `schema.table`. Each module owns the tables of its schema;
 * other modules must not query them directly (enforced by review and dependency-cruiser on
 * repository code). Add tables here in the migration that creates them.
 */

export type OpMode = 'test' | 'live';

/** timestamptz with DB default: Date out, optional on insert. */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
/** Nullable timestamptz without a default. */
type NullableTimestamp = ColumnType<Date | null, Date | string | null, Date | string | null>;

export interface MerchantsTable {
  id: Generated<string>;
  public_id: string;
  slug: string;
  display_name: string;
  platform_fee_bps: Generated<number>;
  status: Generated<'active' | 'suspended'>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ApiKeysTable {
  id: Generated<string>;
  public_id: string;
  merchant_id: string;
  mode: OpMode;
  prefix: string;
  secret_hash: string;
  scopes: Generated<string[]>;
  label: string | null;
  last_used_at: NullableTimestamp;
  revoked_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type LedgerAccountKind =
  'merchant_payable' | 'platform_fee' | 'partner_clearing' | 'suspense';

export interface LedgerAccountsTable {
  id: Generated<string>;
  /** Null for platform accounts (all kinds except merchant_payable). */
  merchant_id: string | null;
  mode: OpMode;
  kind: LedgerAccountKind;
  currency: string;
  created_at: Timestamp;
}

export interface LedgerEntriesTable {
  id: Generated<string>;
  /** Null for unattributed entries (suspense receipts). */
  merchant_id: string | null;
  mode: OpMode;
  idempotency_key: string;
  template: string;
  reference: string | null;
  reverses_entry_id: string | null;
  created_at: Timestamp;
}

export interface LedgerPostingsTable {
  id: Generated<bigint>;
  entry_id: string;
  account_id: string;
  merchant_id: string | null;
  mode: OpMode;
  /** Signed minor units: debit positive, credit negative. Never a float. */
  amount_minor: bigint;
  currency: string;
  created_at: Timestamp;
}

export interface LedgerBalancesTable {
  account_id: string;
  /** Balance in the account's normal direction; constrained >= 0 in the DB. */
  normal_balance_minor: Generated<bigint>;
  version: Generated<bigint>;
  updated_at: Timestamp;
}

export interface CurrenciesTable {
  code: string;
  /** Minor-unit exponent: 2 for PKR (100 paisa = 1 rupee), 0 for JPY. */
  exponent: number;
  name: string;
}

export type PaymentIntentStatus =
  'requires_payment' | 'processing' | 'succeeded' | 'failed' | 'expired';

export interface PaymentIntentsTable {
  id: Generated<string>;
  public_id: string;
  merchant_id: string;
  mode: OpMode;
  /** Positive minor units. Never a float. */
  amount_minor: bigint;
  currency: string;
  status: Generated<PaymentIntentStatus>;
  order_reference: string | null;
  partner_reference: string;
  methods: Generated<string[]>;
  metadata: Generated<Record<string, string>>;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface IdempotencyKeysTable {
  id: Generated<string>;
  merchant_id: string;
  mode: OpMode;
  idempotency_key: string;
  request_method: string;
  request_path: string;
  request_hash: string;
  /** Null until the claiming transaction stores the response. */
  response_status: number | null;
  /** Exact response bytes, replayed verbatim. */
  response_body: string | null;
  created_at: Timestamp;
  expires_at: ColumnType<Date, Date | string, Date | string>;
}

export type PartnerNotificationDisposition =
  | 'applied'
  | 'suspense_unknown_reference'
  | 'suspense_amount_mismatch'
  | 'suspense_intent_terminal'
  | 'suspense_late_beyond_grace';

export interface PartnerNotificationsTable {
  id: Generated<string>;
  partner: 'simulator';
  partner_event_id: string;
  mode: OpMode;
  partner_reference: string;
  amount_minor: bigint;
  currency: string;
  /** SHA-256 hex of the exact signed request body bytes. */
  payload_hash: string;
  payload: Record<string, unknown>;
  /** Null only inside the claiming transaction; set before commit. */
  disposition: PartnerNotificationDisposition | null;
  flagged: Generated<boolean>;
  flag_reason: string | null;
  merchant_id: string | null;
  payment_intent_id: string | null;
  ledger_entry_id: string | null;
  outbox_event_id: string | null;
  received_at: Timestamp;
  processed_at: NullableTimestamp;
}

export interface OutboxTable {
  id: Generated<string>;
  public_id: string;
  /** Null for unattributed (operations) events. */
  merchant_id: string | null;
  mode: OpMode;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  dedupe_key: string | null;
  created_at: Timestamp;
  published_at: NullableTimestamp;
}

export type WebhookEndpointStatus = 'enabled' | 'disabled';

export interface WebhookEndpointsTable {
  id: Generated<string>;
  public_id: string;
  merchant_id: string;
  mode: OpMode;
  url: string;
  description: string | null;
  enabled_events: Generated<string[]>;
  status: Generated<WebhookEndpointStatus>;
  /** AES-256-GCM ciphertext (v1:iv:tag:ct); never serialize to API clients. */
  secret_encrypted: string;
  secret_prefix: string;
  deleted_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type WebhookDeliveryStatus = 'pending' | 'succeeded' | 'dead_letter';

export interface WebhookDeliveriesTable {
  id: Generated<string>;
  public_id: string;
  outbox_event_id: string;
  endpoint_id: string;
  merchant_id: string;
  mode: OpMode;
  event_type: string;
  status: Generated<WebhookDeliveryStatus>;
  attempts: Generated<number>;
  next_attempt_at: Timestamp;
  last_attempt_at: NullableTimestamp;
  claim_token: string | null;
  claimed_until: NullableTimestamp;
  response_status: number | null;
  last_error: string | null;
  delivered_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface Database {
  'identity.merchants': MerchantsTable;
  'identity.api_keys': ApiKeysTable;
  'ledger.accounts': LedgerAccountsTable;
  'ledger.entries': LedgerEntriesTable;
  'ledger.postings': LedgerPostingsTable;
  'ledger.balances': LedgerBalancesTable;
  'ref.currencies': CurrenciesTable;
  'payments.payment_intents': PaymentIntentsTable;
  'http.idempotency_keys': IdempotencyKeysTable;
  'connectors.partner_notifications': PartnerNotificationsTable;
  'events.outbox': OutboxTable;
  'events.webhook_endpoints': WebhookEndpointsTable;
  'events.webhook_deliveries': WebhookDeliveriesTable;
}
