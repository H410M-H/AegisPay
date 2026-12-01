import type { Kysely } from 'kysely';
import type { Config } from '../config.js';
import type { Clock } from './clock.js';
import type { Database } from './db-types.js';

/** Everything a module needs from the outside world, passed explicitly (no globals). */
export interface Deps {
  config: Config;
  db: Kysely<Database>;
  clock: Clock;
}
