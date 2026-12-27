import { withTx, type TenantContext } from '@aegis/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { OpMode } from '../../lib/db-types.js';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { parseApiKey, verifyApiKey } from './keys.js';

/** Resolved identity for an authenticated request: merchant + mode + scopes. */
export interface AuthContext {
  merchantId: string;
  merchantPublicId: string;
  apiKeyId: string;
  mode: OpMode;
  scopes: string[];
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

/** Tenant context for withTx — every authenticated route must pass this. */
export function tenantOf(auth: AuthContext): TenantContext {
  return { merchantId: auth.merchantId, mode: auth.mode };
}

/** The auth context set by the authenticate hook; 401 if the hook did not run. */
export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) throw Errors.unauthenticated();
  return req.auth;
}

interface AuthRow {
  api_key_id: string;
  merchant_id: string;
  merchant_public_id: string;
  merchant_status: string;
  mode: OpMode;
  secret_hash: string;
  scopes: string[];
  revoked_at: Date | null;
  last_used_at: Date | null;
}

const LAST_USED_TOUCH_MS = 5 * 60 * 1000;

/**
 * Fastify preHandler resolving `Authorization: Bearer sk_<mode>_…` to a
 * merchant + mode. Every failure — missing, malformed, unknown, wrong
 * secret, revoked, suspended merchant — is the same 401 envelope, so the
 * response never reveals which check failed.
 */
export function authenticate(deps: Deps) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const header = req.headers.authorization;
    const presented =
      typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const parsed = presented ? parseApiKey(presented) : null;
    if (!parsed) throw Errors.unauthenticated();

    // No tenant context exists yet: the SECURITY DEFINER lookup resolves the
    // prefix as app_role without a permissive SELECT policy on api_keys.
    const row = await withTx(deps.db, async (trx) => {
      const { rows } = await sql<AuthRow>`
        select * from identity.authenticate_api_key(${parsed.prefix})
      `.execute(trx);
      return rows[0];
    });

    if (
      !row ||
      row.mode !== parsed.mode ||
      row.revoked_at !== null ||
      row.merchant_status !== 'active' ||
      !verifyApiKey(presented, deps.config.API_KEY_PEPPER, row.secret_hash)
    ) {
      throw Errors.unauthenticated();
    }

    req.auth = {
      merchantId: row.merchant_id,
      merchantPublicId: row.merchant_public_id,
      apiKeyId: row.api_key_id,
      mode: row.mode,
      scopes: row.scopes,
    };

    // Best-effort last_used_at, throttled so auth is not a write per request.
    const now = deps.clock.now();
    if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > LAST_USED_TOUCH_MS) {
      try {
        await withTx(
          deps.db,
          (trx) =>
            trx
              .updateTable('identity.api_keys')
              .set({ last_used_at: now })
              .where('id', '=', row.api_key_id)
              .execute(),
          { tenant: tenantOf(req.auth) },
        );
      } catch (err) {
        req.log.warn({ err }, 'failed to update api key last_used_at');
      }
    }
  };
}
