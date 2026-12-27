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

export interface Database {
  'identity.merchants': MerchantsTable;
  'identity.api_keys': ApiKeysTable;
}
