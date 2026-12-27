import type { PaymentIntentStatus } from '../../lib/db-types.js';
import { Errors } from '../../lib/errors.js';

export type { PaymentIntentStatus };

/**
 * Payment intent state machine (Slice 1 step 3), as an explicit transition
 * table. The database check constraint bounds the status vocabulary; this
 * table bounds the moves between them, and every status change in the
 * payments module goes through assertTransition.
 *
 *   requires_payment -> processing -> succeeded | failed | expired
 *   requires_payment -> expired            (nobody paid in time)
 *   expired -> succeeded                   (late success, grace-guarded)
 *
 * succeeded and failed are terminal: a failed intent is never resurrected
 * (the merchant creates a new intent), and a succeeded one is corrected
 * only by a reversing ledger entry / refund, never by rewriting status.
 */
export const PAYMENT_INTENT_TRANSITIONS: Readonly<
  Record<PaymentIntentStatus, readonly PaymentIntentStatus[]>
> = Object.freeze({
  requires_payment: Object.freeze(['processing', 'expired'] as const),
  processing: Object.freeze(['succeeded', 'failed', 'expired'] as const),
  succeeded: Object.freeze([] as const),
  failed: Object.freeze([] as const),
  expired: Object.freeze(['succeeded'] as const),
});

export const PAYMENT_INTENT_STATUSES = Object.keys(
  PAYMENT_INTENT_TRANSITIONS,
) as PaymentIntentStatus[];

/**
 * How long after expires_at a partner success callback is still honoured
 * (the customer paid at the deadline; the notification arrived late).
 * After the grace window the money is unattributed and goes to suspense
 * for manual resolution (step 4), never auto-succeeds the intent.
 */
export const LATE_SUCCESS_GRACE_MS = 15 * 60 * 1000;

export interface TransitionContext {
  /** Injected-clock time of the attempted transition. */
  now?: Date;
  /** The intent's expires_at; required to judge a late success. */
  expiresAt?: Date;
}

export function isTerminal(status: PaymentIntentStatus): boolean {
  return PAYMENT_INTENT_TRANSITIONS[status].length === 0;
}

/** Open = still payable / expirable. */
export function isOpen(status: PaymentIntentStatus): boolean {
  return status === 'requires_payment' || status === 'processing';
}

export function canTransition(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
  ctx: TransitionContext = {},
): boolean {
  if (!PAYMENT_INTENT_TRANSITIONS[from].includes(to)) return false;
  if (from === 'expired' && to === 'succeeded') {
    // Late success needs proof it is inside the grace window; without
    // timestamps the safe answer is no.
    if (!ctx.now || !ctx.expiresAt) return false;
    return ctx.now.getTime() <= ctx.expiresAt.getTime() + LATE_SUCCESS_GRACE_MS;
  }
  return true;
}

/** Throw a 409 conflict unless the transition is legal. */
export function assertTransition(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
  ctx: TransitionContext = {},
): void {
  if (canTransition(from, to, ctx)) return;
  const late =
    from === 'expired' && to === 'succeeded'
      ? ' Late success is only accepted within the grace window after expiry.'
      : '';
  throw Errors.conflict(
    'invalid_state_transition',
    `Payment intent cannot move from ${from} to ${to}.${late}`,
  );
}
