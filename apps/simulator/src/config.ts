import { z } from 'zod';

const SimulatorConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Where the simulator listens; host/port are parsed from this URL. */
  SIMULATOR_URL: z.string().url().default('http://localhost:4010'),
  /** API base URL the signed callback is delivered to. */
  API_URL: z.string().url().default('http://localhost:4000'),
  /** Full callback URL override; defaults to API_URL + the connector path. */
  SIMULATOR_CALLBACK_URL: z.string().url().optional(),
  SIMULATOR_SIGNING_SECRET: z.string().min(16).default('sim-test-signing-secret-0001'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export interface SimulatorConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  callbackUrl: string;
  signingSecret: string;
  logLevel: string;
}

/**
 * The simulator is a test partner that can mint "paid" callbacks, so it
 * refuses to run in production at all -- there is no safe production
 * configuration for it. The API independently refuses live-mode simulator
 * notifications (defence in depth).
 */
export function loadSimulatorConfig(env: NodeJS.ProcessEnv = process.env): SimulatorConfig {
  const cfg = SimulatorConfigSchema.parse(env);
  if (cfg.NODE_ENV === 'production') {
    throw new Error('The payment simulator must never run in production');
  }
  const url = new URL(cfg.SIMULATOR_URL);
  return {
    nodeEnv: cfg.NODE_ENV,
    host: url.hostname,
    port: url.port ? (JSON.parse(url.port) as number) : 4010,
    callbackUrl:
      cfg.SIMULATOR_CALLBACK_URL ??
      `${cfg.API_URL.replace(/\/+$/, '')}/v1/connectors/simulator/notifications`,
    signingSecret: cfg.SIMULATOR_SIGNING_SECRET,
    logLevel: cfg.LOG_LEVEL,
  };
}
