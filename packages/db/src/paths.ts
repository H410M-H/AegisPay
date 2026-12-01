import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path to the repository's db/ directory (migrations and functions). */
export const dbDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db');
