/**
 * Money formatting for the web apps (Slice 1 step 6).
 *
 * Amounts are bigint minor units end to end (FR-LED-3): formatting is pure
 * string manipulation on the decimal digits, never float arithmetic, so a
 * value beyond 2^53 renders exactly. The API serializes amounts as a JSON
 * number when exact and a decimal string beyond the safe-integer range;
 * both shapes are accepted here.
 */

/** ISO 4217 minor-unit exponents for the currencies Slice 1 can meet. */
const EXPONENTS: Record<string, number> = {
  PKR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
  SAR: 2,
  INR: 2,
  JPY: 0,
  KRW: 0,
  KWD: 3,
  BHD: 3,
};

export function currencyExponent(currency: string): number {
  return EXPONENTS[currency] ?? 2;
}

export type MinorUnits = bigint | number | string;

function toBigIntMinor(amount: MinorUnits): bigint {
  if (typeof amount === 'bigint') return amount;
  if (typeof amount === 'number') {
    if (!Number.isSafeInteger(amount)) {
      throw new Error(`Amount ${amount} is not a safe integer; pass minor units as a string.`);
    }
    return BigInt(amount);
  }
  if (!/^-?\d+$/.test(amount)) throw new Error(`Amount "${amount}" is not integer minor units.`);
  return BigInt(amount);
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Format minor units as a major-unit decimal string, e.g.
 * formatMinor(545000, 'PKR') === '5,450.00', formatMinor(-1090, 'PKR') === '-10.90'.
 */
export function formatMinor(amount: MinorUnits, currency: string): string {
  const minor = toBigIntMinor(amount);
  const exponent = currencyExponent(currency);
  const sign = minor < 0n ? '-' : '';
  const digits = (minor < 0n ? -minor : minor).toString().padStart(exponent + 1, '0');
  if (exponent === 0) return `${sign}${groupThousands(digits)}`;
  const whole = digits.slice(0, -exponent);
  const fraction = digits.slice(-exponent);
  return `${sign}${groupThousands(whole)}.${fraction}`;
}

/** formatMinor with the currency code, e.g. 'PKR 5,450.00'. */
export function formatMoney(amount: MinorUnits, currency: string): string {
  return `${currency} ${formatMinor(amount, currency)}`;
}

/**
 * Parse a major-unit decimal string typed by a human (dashboard "new
 * payment" form) into minor units, exactly: '5450.5' PKR -> 545050n.
 * Returns null for anything that is not a positive amount representable
 * in the currency's minor units (no rounding, ever).
 */
export function parseMajorToMinor(input: string, currency: string): bigint | null {
  const exponent = currencyExponent(currency);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(input.trim());
  if (!match) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > exponent) return null;
  const minor = BigInt(match[1]! + fraction.padEnd(exponent, '0'));
  return minor > 0n ? minor : null;
}
