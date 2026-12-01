/**
 * Kysely table types, keyed by `schema.table`. Each module owns the tables of its schema;
 * other modules must not query them directly (enforced by review and dependency-cruiser on
 * repository code). Add tables here in the migration that creates them.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Database {}
