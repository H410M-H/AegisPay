import type { CheckoutStatus } from './api';

/** Statuses after which polling stops: the payer can do nothing more here. */
export function isFinalStatus(status: CheckoutStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'expired';
}

/** Whole seconds until expiry, floored at zero. */
export function secondsUntilExpiry(expiresAtIso: string, nowMs: number): number {
  const remainingMs = new Date(expiresAtIso).getTime() - nowMs;
  return remainingMs <= 0 ? 0 : Math.ceil(remainingMs / 1000);
}

/** Countdown label: '14:59', or '1:02:03' past an hour. */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
  const ss = String(rest).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
