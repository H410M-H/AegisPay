import { withTx } from '@aegis/db';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { authenticate, hasScope, requireAuth, tenantOf } from '../identity/index.js';
import { SsrfBlockedError } from './ssrf.js';
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  getWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  rotateWebhookEndpointSecret,
  serializeWebhookDelivery,
  serializeWebhookEndpoint,
  updateWebhookEndpoint,
} from './webhooks.js';

/**
 * /v1/webhook_endpoints CRUD (Slice 1 step 5).
 *
 * Reads need webhooks:read, mutations webhooks:write (`*` grants both).
 * The endpoint's mode is the API key's mode -- a test key manages test
 * endpoints (localhost http allowed for the demo receiver), a live key
 * manages live endpoints (https to public addresses only; ssrf.ts).
 * Cross-tenant/cross-mode/unknown ids are one 404. The signing secret is
 * returned only by create and rotate_secret, never by reads.
 */

const EnabledEvents = z
  .array(
    z
      .string()
      .regex(
        /^(\*|[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+)$/,
        'enabled_events entries must be "*" or a dotted event type',
      ),
  )
  .min(1)
  .max(50)
  .refine((events) => new Set(events).size === events.length, 'enabled_events must be unique');

const CreateBody = z.strictObject({
  url: z.string().min(1).max(2048),
  description: z.string().max(500).optional(),
  enabled_events: EnabledEvents.default(['*']),
});

const UpdateBody = z
  .strictObject({
    url: z.string().min(1).max(2048).optional(),
    description: z.string().max(500).nullable().optional(),
    enabled_events: EnabledEvents.optional(),
    status: z.enum(['enabled', 'disabled']).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required');

const EndpointParams = z.object({ id: z.string().min(1).max(64) });

/** SSRF/URL validation failures are merchant-fixable 400s, not 500s. */
function urlError(err: unknown): never {
  if (err instanceof SsrfBlockedError) {
    throw Errors.invalid('webhook_url_invalid', err.message, 'url');
  }
  throw err;
}

export function registerWebhookRoutes(app: FastifyInstance, deps: Deps): void {
  void app.register(async (instance) => {
    // preValidation: authentication before body validation, so an
    // unauthenticated request is a 401, never a schema-leaking 400.
    instance.addHook('preValidation', authenticate(deps));
    const routes = instance.withTypeProvider<ZodTypeProvider>();

    const requireScope = (req: Parameters<typeof requireAuth>[0], scope: string) => {
      const auth = requireAuth(req);
      if (!hasScope(auth.scopes, scope)) {
        throw Errors.forbidden('insufficient_scope', `This API key lacks ${scope}.`);
      }
      return auth;
    };

    routes.post('/v1/webhook_endpoints', { schema: { body: CreateBody } }, async (req, reply) => {
      const auth = requireScope(req, 'webhooks:write');
      try {
        const created = await withTx(
          deps.db,
          (trx) =>
            createWebhookEndpoint(trx, {
              merchantId: auth.merchantId,
              mode: auth.mode,
              url: req.body.url,
              ...(req.body.description !== undefined ? { description: req.body.description } : {}),
              enabledEvents: req.body.enabled_events,
              dataKey: deps.config.DATA_KEY,
            }),
          { tenant: tenantOf(auth) },
        );
        return reply.status(201).send(serializeWebhookEndpoint(created.endpoint, created.secret));
      } catch (err) {
        return urlError(err);
      }
    });

    routes.get('/v1/webhook_endpoints', async (req) => {
      const auth = requireScope(req, 'webhooks:read');
      const endpoints = await withTx(deps.db, (trx) => listWebhookEndpoints(trx), {
        tenant: tenantOf(auth),
      });
      return { object: 'list', data: endpoints.map((e) => serializeWebhookEndpoint(e)) };
    });

    routes.get('/v1/webhook_endpoints/:id', { schema: { params: EndpointParams } }, async (req) => {
      const auth = requireScope(req, 'webhooks:read');
      const endpoint = await withTx(deps.db, (trx) => getWebhookEndpoint(trx, req.params.id), {
        tenant: tenantOf(auth),
      });
      if (!endpoint) throw Errors.notFound('webhook_endpoint', 'id');
      return serializeWebhookEndpoint(endpoint);
    });

    routes.patch(
      '/v1/webhook_endpoints/:id',
      { schema: { params: EndpointParams, body: UpdateBody } },
      async (req) => {
        const auth = requireScope(req, 'webhooks:write');
        try {
          const endpoint = await withTx(
            deps.db,
            (trx) =>
              updateWebhookEndpoint(trx, req.params.id, {
                mode: auth.mode,
                ...(req.body.url !== undefined ? { url: req.body.url } : {}),
                ...(req.body.description !== undefined
                  ? { description: req.body.description }
                  : {}),
                ...(req.body.enabled_events !== undefined
                  ? { enabledEvents: req.body.enabled_events }
                  : {}),
                ...(req.body.status !== undefined ? { status: req.body.status } : {}),
              }),
            { tenant: tenantOf(auth) },
          );
          if (!endpoint) throw Errors.notFound('webhook_endpoint', 'id');
          return serializeWebhookEndpoint(endpoint);
        } catch (err) {
          return urlError(err);
        }
      },
    );

    routes.delete(
      '/v1/webhook_endpoints/:id',
      { schema: { params: EndpointParams } },
      async (req) => {
        const auth = requireScope(req, 'webhooks:write');
        const deleted = await withTx(
          deps.db,
          (trx) => deleteWebhookEndpoint(trx, req.params.id, deps.clock.now()),
          { tenant: tenantOf(auth) },
        );
        if (!deleted) throw Errors.notFound('webhook_endpoint', 'id');
        return { id: req.params.id, object: 'webhook_endpoint', deleted: true };
      },
    );

    routes.post(
      '/v1/webhook_endpoints/:id/rotate_secret',
      { schema: { params: EndpointParams } },
      async (req) => {
        const auth = requireScope(req, 'webhooks:write');
        const rotated = await withTx(
          deps.db,
          (trx) => rotateWebhookEndpointSecret(trx, req.params.id, deps.config.DATA_KEY),
          { tenant: tenantOf(auth) },
        );
        if (!rotated) throw Errors.notFound('webhook_endpoint', 'id');
        return serializeWebhookEndpoint(rotated.endpoint, rotated.secret);
      },
    );

    routes.get(
      '/v1/webhook_endpoints/:id/deliveries',
      { schema: { params: EndpointParams } },
      async (req) => {
        const auth = requireScope(req, 'webhooks:read');
        const deliveries = await withTx(
          deps.db,
          async (trx) => {
            const endpoint = await getWebhookEndpoint(trx, req.params.id);
            if (!endpoint) return null;
            return listWebhookDeliveries(trx, req.params.id);
          },
          { tenant: tenantOf(auth) },
        );
        if (!deliveries) throw Errors.notFound('webhook_endpoint', 'id');
        return { object: 'list', data: deliveries.map(serializeWebhookDelivery) };
      },
    );
  });
}
