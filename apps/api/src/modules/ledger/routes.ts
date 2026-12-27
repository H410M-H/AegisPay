import { withTx } from '@aegis/db';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { authenticate, hasScope, requireAuth, tenantOf } from '../identity/index.js';
import { listBalances } from './service.js';

/**
 * GET /v1/balances (Slice 1 step 6, dashboard read model).
 *
 * The merchant's own account balances in the API key's mode, straight from
 * ledger.balances under tenant RLS -- the dashboard number is the SQL
 * number. Requires ledger:read (`*` grants it). Platform-account balances
 * (partner clearing, platform fee, suspense) are operations data and are
 * never returned here.
 */
export function registerLedgerRoutes(app: FastifyInstance, deps: Deps): void {
  void app.register(async (instance) => {
    instance.addHook('preValidation', authenticate(deps));

    instance.get('/v1/balances', async (req) => {
      const auth = requireAuth(req);
      if (!hasScope(auth.scopes, 'ledger:read')) {
        throw Errors.forbidden('insufficient_scope', 'This API key lacks ledger:read.');
      }
      const balances = await withTx(deps.db, (trx) => listBalances(trx), {
        tenant: tenantOf(auth),
      });
      return {
        object: 'list',
        data: balances.map((balance) => ({
          object: 'balance',
          account_kind: balance.kind,
          currency: balance.currency,
          // Normal-direction minor units; string only beyond 2^53.
          amount:
            balance.normal_balance_minor <= BigInt(Number.MAX_SAFE_INTEGER)
              ? (JSON.parse(balance.normal_balance_minor.toString()) as number)
              : balance.normal_balance_minor.toString(),
          livemode: auth.mode === 'live',
        })),
      };
    });
  });
}
