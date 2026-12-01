import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, resetDatabase } from './migrate.js';

const base =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/aegis_test';
const url = base.replace(/\/[^/]+$/, '/aegis_migrator_test');
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'aegis-mig-'));
  await mkdir(path.join(dir, 'migrations'));
  await mkdir(path.join(dir, 'functions'));
  await writeFile(
    path.join(dir, 'migrations', '0001_a.sql'),
    'create table t (id int primary key);',
  );
  await writeFile(
    path.join(dir, 'functions', 'f.sql'),
    'create or replace function f() returns int language sql as $$ select 1 $$;',
  );
});

afterAll(async () => {
  const admin = new pg.Client({ connectionString: base.replace(/\/[^/]+$/, '/postgres') });
  await admin.connect();
  await admin.query('drop database if exists aegis_migrator_test with (force)');
  await admin.end();
});

describe('migration runner', () => {
  it('applies once and is idempotent', async () => {
    await resetDatabase({ connectionString: url, dbDir: dir });
    const second = await migrate({ connectionString: url, dbDir: dir });
    expect(second.applied).toEqual([]);
  });

  it('re-applies changed repeatable functions', async () => {
    await writeFile(
      path.join(dir, 'functions', 'f.sql'),
      'create or replace function f() returns int language sql as $$ select 2 $$;',
    );
    const res = await migrate({ connectionString: url, dbDir: dir });
    expect(res.applied).toEqual(['function:f.sql']);
  });

  it('refuses an edited migration', async () => {
    await writeFile(
      path.join(dir, 'migrations', '0001_a.sql'),
      'create table t (id bigint primary key);',
    );
    await expect(migrate({ connectionString: url, dbDir: dir })).rejects.toThrow(
      /edited after being applied/,
    );
  });
});
