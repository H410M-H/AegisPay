import { describe, expect, it } from 'vitest';
import { formatCountdown, isFinalStatus, secondsUntilExpiry } from './checkout';

describe('checkout helpers', () => {
  it('final statuses stop polling', () => {
    expect(isFinalStatus('succeeded')).toBe(true);
    expect(isFinalStatus('failed')).toBe(true);
    expect(isFinalStatus('expired')).toBe(true);
    expect(isFinalStatus('requires_payment')).toBe(false);
    expect(isFinalStatus('processing')).toBe(false);
  });

  it('countdown seconds floor at zero and round up partial seconds', () => {
    const expiry = '2027-02-01T10:15:00Z';
    const expiryMs = new Date(expiry).getTime();
    expect(secondsUntilExpiry(expiry, expiryMs - 90_000)).toBe(90);
    expect(secondsUntilExpiry(expiry, expiryMs - 89_500)).toBe(90);
    expect(secondsUntilExpiry(expiry, expiryMs + 5_000)).toBe(0);
  });

  it('formats mm:ss and h:mm:ss', () => {
    expect(formatCountdown(899)).toBe('14:59');
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(5)).toBe('0:05');
    expect(formatCountdown(3723)).toBe('1:02:03');
    expect(formatCountdown(0)).toBe('0:00');
  });
});
