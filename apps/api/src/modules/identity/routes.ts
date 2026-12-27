import { withTx } from '@aegis/db';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { authenticate, requireAuth, tenantOf } from './auth.js';

/**
 * Authenticated identity read routes. Every query runs in withTx with the
 * caller's tenant context, so RLS — not application filtering — is what
 * hides other tenants' and other modes' rows (404, never 403).
 */
export function registerIdentityRoutes(app: FastifyInstance, deps: Deps): void {
  void app.register(async (instance) => {
    instance.addHook('preHandler', authenticate(deps));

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
      const keys = await withTx(
        deps.db,
        (trx) =>
          trx
            .selectFrom('identity.api_keys')
            .select([
              'public_id',
              'prefix',
              'mode',
              'scopes',
              'label',
              'last_used_at',
              'revoked_at',
              'created_at',
            ])
            .orderBy('created_at', 'asc')
            .execute(),
        { tenant: tenantOf(auth) },
      );
      return { object: 'list', data: keys.map(serializeApiKey) };
    });

    instance.get<{ Params: { id: string } }>('/v1/api_keys/:id', async (req) => {
      const auth = requireAuth(req);
      const key = await withTx(
        deps.db,
        (trx) =>
          trx
            .selectFrom('identity.api_keys')
            .select([
              'public_id',
              'prefix',
              'mode',
              'scopes',
              'label',
              'last_used_at',
              'revoked_at',
              'created_at',
            ])
            .where('public_id', '=', req.params.id)
            .executeTakeFirst(),
        { tenant: tenantOf(auth) },
      );
      // Cross-tenant and cross-mode ids are invisible under RLS: same 404 as
      // a genuinely unknown id, so existence never leaks.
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
