import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

export interface MigrateOptions {
  connectionString: string;
  /** Directory holding db/migrations and db/functions. */
  dbDir: string;
  log?: (msg: string) => void;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function sqlFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  } catch {
    return [];
  }
}

/**
 * Forward-only migrations: each file in db/migrations runs once, in name order, in its own
 * transaction. Editing an applied migration is an error. Files in db/functions are repeatable
 * (CREATE OR REPLACE) and re-applied whenever their checksum changes.
 */
export async function migrate(opts: MigrateOptions): Promise<{ applied: string[] }> {
  const log = opts.log ?? (() => {});
  const client = new pg.Client({ connectionString: opts.connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query(`select pg_advisory_lock(hashtext('aegis_migrations'))`);
    await client.query(`create table if not exists public.schema_migrations (
      name text primary key, checksum text not null, kind text not null default 'migration',
      applied_at timestamptz not null default now())`);
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'select name, checksum from public.schema_migrations',
    );
    const done = new Map(rows.map((r) => [r.name, r.checksum]));

    const run = async (kind: 'migration' | 'function', dir: string) => {
      for (const file of await sqlFiles(dir)) {
        const name = `${kind}:${file}`;
        const body = await readFile(path.join(dir, file), 'utf8');
        const sum = sha256(body);
        const prev = done.get(name);
        if (prev === sum) continue;
        if (prev && kind === 'migration') {
          throw new Error(`Migration ${file} was edited after being applied. Add a new migration.`);
        }
        await client.query('begin');
        try {
          await client.query(body);
          await client.query(
            `insert into public.schema_migrations (name, checksum, kind) values ($1, $2, $3)
             on conflict (name) do update set checksum = excluded.checksum, applied_at = now()`,
            [name, sum, kind],
          );
          await client.query('commit');
        } catch (err) {
          await client.query('rollback');
          throw new Error(`Failed applying ${name}: ${(err as Error).message}`, { cause: err });
        }
        applied.push(name);
        log(`applied ${name}`);
      }
    };
    await run('migration', path.join(opts.dbDir, 'migrations'));
    await run('function', path.join(opts.dbDir, 'functions'));
  } finally {
    await client.query(`select pg_advisory_unlock(hashtext('aegis_migrations'))`).catch(() => {});
    await client.end();
  }
  return { applied };
}

/** Drop and recreate the database named in the connection string, then migrate. Dev/test only. */
export async function resetDatabase(opts: MigrateOptions): Promise<void> {
  const url = new URL(opts.connectionString);
  const dbName = decodeURIComponent(url.pathname.slice(1));
  if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error(`Refusing to reset database "${dbName}"`);
  if (!/(_dev|_test)$/.test(dbName)) throw new Error(`Reset is only allowed for *_dev or *_test`);
  const admin = new URL(opts.connectionString);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`drop database if exists ${dbName} with (force)`);
    await client.query(`create database ${dbName}`);
  } finally {
    await client.end();
  }
  await migrate(opts);
}
