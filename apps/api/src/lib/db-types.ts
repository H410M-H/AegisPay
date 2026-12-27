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

export interface Database {
  'identity.merchants': MerchantsTable;
  'identity.api_keys': ApiKeysTable;
  'ledger.accounts': LedgerAccountsTable;
  'ledger.entries': LedgerEntriesTable;
  'ledger.postings': LedgerPostingsTable;
  'ledger.balances': LedgerBalancesTable;
}
