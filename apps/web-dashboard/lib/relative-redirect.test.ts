import { describe, expect, it } from 'vitest';
import { relativeRedirect } from './relative-redirect';

describe('relativeRedirect', () => {
  it('emits a relative Location, never the container bind address', () => {
    const response = relativeRedirect('/');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
    expect(relativeRedirect('/login?error=1').headers.get('location')).toBe('/login?error=1');
  });

  it('rejects absolute and protocol-relative targets', () => {
    expect(() => relativeRedirect('http://0.0.0.0:3000/')).toThrow(/same-origin/);
    expect(() => relativeRedirect('//evil.example/')).toThrow(/same-origin/);
  });
});
