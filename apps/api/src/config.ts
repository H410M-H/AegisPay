import { z } from 'zod';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url().default('postgres://postgres:postgres@localhost:5432/aegis_dev'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  /** Platform-assigned port (Syncbay sets PORT); wins over API_PORT when set. */
  PORT: z.coerce.number().int().positive().optional(),
  API_HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_KEY_PEPPER: z.string().min(16).default('dev-only-pepper-change-me'),
  PUBLIC_CHECKOUT_BASE_URL: z.string().url().default('http://localhost:3002'),
  SIMULATOR_URL: z.string().url().default('http://localhost:4010'),
  SIMULATOR_SIGNING_SECRET: z.string().min(16).default('sim-test-signing-secret-0001'),
  BLOBSTORE_DIR: z.string().default('.blobstore'),
  WORKER_POLL_MS: z.coerce.number().int().positive().default(1000),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().positive().max(100).default(8),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  DATA_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'DATA_KEY must be 32 bytes hex')
    .default('00'.repeat(32)),
  /**
   * One-time deployed-demo bootstrap: when set, the API seeds the demo
   * merchant + this exact test key on boot (idempotent, hash only, never
   * logged) and fails fast if it cannot. Delete after seeding is verified.
   * Format is validated here so a malformed operator key fails loudly at
   * start-up instead of silently rolling back a separate seed step.
   */
  AEGISPAY_BOOTSTRAP_API_KEY: z
    .string()
    .regex(
      /^sk_test_[0-9a-f]{60}$/,
      'AEGISPAY_BOOTSTRAP_API_KEY must be sk_test_ followed by exactly 60 lowercase hex chars',
    )
    .optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

/** Load and validate configuration once at start-up. Production refuses development defaults. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = { ...env };
  if (!cleaned.AEGISPAY_BOOTSTRAP_API_KEY) delete cleaned.AEGISPAY_BOOTSTRAP_API_KEY;
  const parsed = ConfigSchema.parse(cleaned);
  const cfg = { ...parsed, API_PORT: parsed.PORT ?? parsed.API_PORT };
  if (cfg.NODE_ENV === 'production') {
    if (cfg.API_KEY_PEPPER.startsWith('dev-only'))
      throw new Error('API_KEY_PEPPER must be set in production');
    if (cfg.SIMULATOR_SIGNING_SECRET.startsWith('sim-test'))
      throw new Error('SIMULATOR_SIGNING_SECRET must be set in production');
    if (/^0+$/.test(cfg.DATA_KEY)) throw new Error('DATA_KEY must be set in production');
  }
  return cfg;
}
