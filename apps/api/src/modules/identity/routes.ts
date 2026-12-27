import { withTx } from '@aegis/db';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { authenticate, requireAuth, tenantOf, type AuthContext } from './auth.js';
import { API_KEY_SCOPES, DEFAULT_API_KEY_SCOPES, hasScope } from './keys.js';
import { createApiKey, revokeApiKey } from './service.js';

/**
 * Authenticated identity routes: merchant read + API key management
 * (list/create/revoke for the dashboard, step 6). Every query runs in
 * withTx with the caller's tenant context, so RLS — not application
 * filtering — is what hides other tenants' and other modes' rows (404,
 * never 403).
 *
 * Scopes: reads need api_keys:read, create/revoke need api_keys:write
 * (`*` grants both). A new key is minted in the caller's mode, its secret
 * is returned exactly once, and its scopes must be a subset of the
 * caller's (unless the caller holds `*`) so a scoped key can never
 * escalate itself by minting a stronger one. Revocation is idempotent
 * and takes effect on the very next request (auth checks revoked_at).
 */

const API_KEY_COLUMNS = [
  'public_id',
  'prefix',
  'mode',
  'scopes',
  'label',
  'last_used_at',
  'revoked_at',
  'created_at',
] as const;

const CreateApiKeyBody = z.strictObject({
  label: z.string().trim().min(1).max(120).optional(),
  scopes: z
    .array(z.enum(API_KEY_SCOPES))
    .min(1)
    .max(API_KEY_SCOPES.length)
    .refine(
      (scopes) => new Set(scopes).size === scopes.length,
      'scopes must not contain duplicates',
    )
    .optional(),
});

const ApiKeyParams = z.object({ id: z.string().min(1).max(64) });

function requireScope(auth: AuthContext, scope: string): void {
  if (!hasScope(auth.scopes, scope)) {
    throw Errors.forbidden('insufficient_scope', `This API key lacks ${scope}.`);
  }
}

export function registerIdentityRoutes(app: FastifyInstance, deps: Deps): void {
  void app.register(async (instance) => {
    // preValidation, not preHandler: authentication must run before body
    // validation so an unauthenticated request is a 401, never a 400 that
    // leaks schema details (same rule as payments/events routes).
    instance.addHook('preValidation', authenticate(deps));
    const routes = instance.withTypeProvider<ZodTypeProvider>();

    instance.get('/v1/merchant', async (req) => {
      const auth = requireAuth(req);
      const merchant = await withTx(
        deps.db,
        (trx) =>
          trx
            .selectFrom('identity.merchants')
            .select([
              'public_id',
              'slug',
              'display_name',
              'platform_fee_bps',
              'status',
              'created_at',
            ])
            .where('id', '=', auth.merchantId)
            .executeTakeFirst(),
        { tenant: tenantOf(auth) },
      );
      if (!merchant) throw Errors.notFound('merchant');
      return {
        id: merchant.public_id,
        object: 'merchant',
        slug: merchant.slug,
        display_name: merchant.display_name,
        platform_fee_bps: merchant.platform_fee_bps,
        status: merchant.status,
        livemode: auth.mode === 'live',
        created_at: merchant.created_at.toISOString(),
      };
    });

    instance.get('/v1/api_keys', async (req) => {
      const auth = requireAuth(req);
      requireScope(auth, 'api_keys:read');
      const keys = await withTx(
        deps.db,
        (trx) =>
          trx
            .selectFrom('identity.api_keys')
            .select(API_KEY_COLUMNS)
            .orderBy('created_at', 'asc')
            .execute(),
        { tenant: tenantOf(auth) },
      );
      return { object: 'list', data: keys.map(serializeApiKey) };
    });

    routes.post('/v1/api_keys', { schema: { body: CreateApiKeyBody } }, async (req, reply) => {
      const auth = requireAuth(req);
      requireScope(auth, 'api_keys:write');
      const scopes = req.body.scopes ?? [...DEFAULT_API_KEY_SCOPES];
      // No escalation: a scoped key may only mint keys at or below its own
      // scopes. Only a `*` key may mint another `*` key.
      const escalated = scopes.filter((scope) => !hasScope(auth.scopes, scope));
      if (escalated.length > 0) {
        throw Errors.forbidden(
          'scope_escalation',
          `This API key cannot grant scopes it does not hold: ${escalated.join(', ')}.`,
        );
      }
      const created = await withTx(
        deps.db,
        (trx) =>
          createApiKey(trx, {
            merchantId: auth.merchantId,
            mode: auth.mode,
            pepper: deps.config.API_KEY_PEPPER,
            scopes,
            ...(req.body.label ? { label: req.body.label } : {}),
          }),
        { tenant: tenantOf(auth) },
      );
      // The plaintext secret is shown exactly once, in this response.
      return reply.status(201).send({
        id: created.id,
        object: 'api_key',
        prefix: created.prefix,
        livemode: created.mode === 'live',
        scopes: created.scopes,
        label: req.body.label ?? null,
        secret: created.plaintext,
        last_used_at: null,
        revoked_at: null,
        created_at: deps.clock.now().toISOString(),
      });
    });

    instance.get<{ Params: { id: string } }>('/v1/api_keys/:id', async (req) => {
      const auth = requireAuth(req);
      requireScope(auth, 'api_keys:read');
      const key = await withTx(
        deps.db,
        (trx) =>
          trx
            .selectFrom('identity.api_keys')
            .select(API_KEY_COLUMNS)
            .where('public_id', '=', req.params.id)
            .executeTakeFirst(),
        { tenant: tenantOf(auth) },
      );
      // Cross-tenant and cross-mode ids are invisible under RLS: same 404 as
      // a genuinely unknown id, so existence never leaks.
      if (!key) throw Errors.notFound('api_key', 'id');
      return serializeApiKey(key);
    });

    routes.post('/v1/api_keys/:id/revoke', { schema: { params: ApiKeyParams } }, async (req) => {
      const auth = requireAuth(req);
      requireScope(auth, 'api_keys:write');
      const key = await withTx(
        deps.db,
        async (trx) => {
          const existing = await trx
            .selectFrom('identity.api_keys')
            .select(API_KEY_COLUMNS)
            .where('public_id', '=', req.params.id)
            .executeTakeFirst();
          if (!existing) return null;
          if (!existing.revoked_at) {
            await revokeApiKey(trx, req.params.id, deps.clock.now());
            return trx
              .selectFrom('identity.api_keys')
              .select(API_KEY_COLUMNS)
              .where('public_id', '=', req.params.id)
              .executeTakeFirstOrThrow();
          }
          // Already revoked: idempotent success with the original stamp.
          return existing;
        },
        { tenant: tenantOf(auth) },
      );
      if (!key) throw Errors.notFound('api_key', 'id');
      return serializeApiKey(key);
    });
  });
}

interface ApiKeyRow {
  public_id: string;
  prefix: string;
  mode: 'test' | 'live';
  scopes: string[];
  label: string | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

function serializeApiKey(key: ApiKeyRow) {
  return {
    id: key.public_id,
    object: 'api_key',
    prefix: key.prefix,
    livemode: key.mode === 'live',
    scopes: key.scopes,
    label: key.label,
    last_used_at: key.last_used_at?.toISOString() ?? null,
    revoked_at: key.revoked_at?.toISOString() ?? null,
    created_at: key.created_at.toISOString(),
  };
}
