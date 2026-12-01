import { migrate, resetDatabase } from './migrate.js';

import { dbDir } from './paths.js';
const url = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/aegis_dev';
const cmd = process.argv[2];
const log = (m: string) => console.log(m);

try {
  if (cmd === 'migrate') {
    const { applied } = await migrate({ connectionString: url, dbDir, log });
    console.log(applied.length ? `${applied.length} change(s) applied` : 'database is up to date');
  } else if (cmd === 'reset') {
    await resetDatabase({ connectionString: url, dbDir, log });
    console.log('database reset and migrated');
  } else {
    console.error('usage: cli.ts migrate|reset');
    process.exitCode = 2;
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
