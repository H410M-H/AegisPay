import type { FastifyInstance } from 'fastify';
import type { Deps } from '../../lib/deps.js';
import { processSimulatorNotification } from './service.js';
import { PARTNER_SIGNATURE_HEADER } from './signature.js';

/**
 * POST /v1/connectors/simulator/notifications (Slice 1 step 4).
 *
 * No API-key auth: the HMAC signature is the authentication, verified
 * over the exact request bytes. The encapsulated content-type parser
 * therefore hands the handler the raw body string instead of parsed JSON
 * (re-serialising parsed JSON would not reproduce the signed bytes).
 * Other routes keep the default JSON parser.
 */
export function registerConnectorRoutes(app: FastifyInstance, deps: Deps): void {
  void app.register(async (instance) => {
    instance.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
      done(null, body);
    });

    instance.post('/v1/connectors/simulator/notifications', async (req, reply) => {
      const rawBody = typeof req.body === 'string' ? req.body : '';
      const header = req.headers[PARTNER_SIGNATURE_HEADER];
      const result = await processSimulatorNotification(
        deps,
        rawBody,
        typeof header === 'string' ? header : undefined,
      );
      return reply.status(result.status).send(result.body);
    });
  });
}
