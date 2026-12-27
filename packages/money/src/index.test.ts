import { describe, expect, it } from 'vitest';
import { formatMinor, formatMoney, parseMajorToMinor } from './index.js';

describe('formatMinor', () => {
  it('formats PKR paisa as rupees with grouping', () => {
    expect(formatMinor(545_000, 'PKR')).toBe('5,450.00');
    expect(formatMinor(100, 'PKR')).toBe('1.00');
    expect(formatMinor(5, 'PKR')).toBe('0.05');
    expect(formatMinor(0, 'PKR')).toBe('0.00');
    expect(formatMinor(123_456_789, 'PKR')).toBe('1,234,567.89');
  });

  it('keeps the sign for ledger legs', () => {
    expect(formatMinor(-545_000, 'PKR')).toBe('-5,450.00');
    expect(formatMinor(-1_090n, 'PKR')).toBe('-10.90');
  });

  it('is exact beyond the JS safe-integer range via string/bigint', () => {
    expect(formatMinor('900719925474099300', 'PKR')).toBe('9,007,199,254,740,993.00');
    expect(formatMinor(9_007_199_254_740_993_00n, 'PKR')).toBe('9,007,199,254,740,993.00');
  });

  it('honours zero- and three-exponent currencies', () => {
    expect(formatMinor(5_450, 'JPY')).toBe('5,450');
    expect(formatMinor(5_450, 'KWD')).toBe('5.450');
  });

  it('rejects non-integer input instead of rounding money', () => {
    expect(() => formatMinor(1.5, 'PKR')).toThrow(/safe integer/);
    expect(() => formatMinor('10.5', 'PKR')).toThrow(/integer minor units/);
  });

  it('formatMoney prefixes the currency code', () => {
    expect(formatMoney(545_000, 'PKR')).toBe('PKR 5,450.00');
  });
});

describe('parseMajorToMinor', () => {
  it('parses exact major-unit input', () => {
    expect(parseMajorToMinor('5450', 'PKR')).toBe(545_000n);
    expect(parseMajorToMinor('5450.5', 'PKR')).toBe(545_050n);
    expect(parseMajorToMinor('0.01', 'PKR')).toBe(1n);
    expect(parseMajorToMinor(' 100 ', 'JPY')).toBe(100n);
  });

  it('rejects unrepresentable or non-positive input (never rounds)', () => {
    expect(parseMajorToMinor('1.005', 'PKR')).toBeNull();
    expect(parseMajorToMinor('0', 'PKR')).toBeNull();
    expect(parseMajorToMinor('-5', 'PKR')).toBeNull();
    expect(parseMajorToMinor('1,000', 'PKR')).toBeNull();
    expect(parseMajorToMinor('', 'PKR')).toBeNull();
    expect(parseMajorToMinor('abc', 'PKR')).toBeNull();
  });
});
