import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Deps } from '../lib/deps.js';
import { ulid } from '../lib/ids.js';
import { registerConnectorRoutes } from '../modules/connectors/index.js';
import { registerWebhookRoutes } from '../modules/events/index.js';
import { registerIdentityRoutes } from '../modules/identity/index.js';
import { registerLedgerRoutes } from '../modules/ledger/index.js';
import { registerPaymentRoutes } from '../modules/payments/index.js';
import { registerErrorHandling } from './errors.js';
import { registerHealthRoutes } from './health.js';

export interface BuildAppOptions {
  /** Override logger (tests pass a capturing stream). */
  logger?: boolean | Record<string, unknown>;
}

/** Paths and headers that must never reach logs (keys, signatures, personal data). */
export const LOG_REDACT = [
  'req.headers.authorization',
  'req.headers["idempotency-key"]',
  'req.headers["aegispay-signature"]',
  'req.headers["x-partner-signature"]',
  'req.headers.cookie',
  '*.secret',
  '*.api_key',
  '*.password',
  '*.iban',
  '*.cnic',
];

export async function buildApp(deps: Deps, opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? {
      level: deps.config.LOG_LEVEL,
      redact: { paths: LOG_REDACT, censor: '[redacted]' },
    },
    genReqId: () => `req_${ulid()}`,
    requestIdHeader: false,
    bodyLimit: 1_048_576,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook('onSend', async (req, reply) => {
    reply.header('Request-Id', req.id);
  });
  registerErrorHandling(app);
  registerHealthRoutes(app, deps);
  registerIdentityRoutes(app, deps);
  registerPaymentRoutes(app, deps);
  registerLedgerRoutes(app, deps);
  registerConnectorRoutes(app, deps);
  registerWebhookRoutes(app, deps);
  return app;
}
