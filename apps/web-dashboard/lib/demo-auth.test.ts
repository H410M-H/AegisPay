import { describe, expect, it } from 'vitest';
import {
  demoLoginEnabled,
  demoSessionToken,
  isValidDemoPassword,
  isValidDemoSession,
} from './demo-auth';

const PASSWORD = 'correct-horse-battery';
const prod = { NODE_ENV: 'production', DASHBOARD_DEMO_PASSWORD: PASSWORD } as NodeJS.ProcessEnv;

describe('demo dashboard access gate', () => {
  it('requires the configured password in production', () => {
    expect(isValidDemoPassword(PASSWORD, prod)).toBe(true);
    expect(isValidDemoPassword('anything-else', prod)).toBe(false);
    expect(isValidDemoPassword('', prod)).toBe(false);
  });

  it('fails closed in production when no password is configured', () => {
    const env = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
    expect(demoLoginEnabled(env)).toBe(false);
    expect(isValidDemoPassword('anything', env)).toBe(false);
    expect(isValidDemoSession('demo', env)).toBe(false);
  });

  it('rejects a too-short configured password', () => {
    const env = { NODE_ENV: 'production', DASHBOARD_DEMO_PASSWORD: 'short' } as NodeJS.ProcessEnv;
    expect(isValidDemoPassword('short', env)).toBe(false);
  });

  it('session cookie is a hash of the password, not the password or the stub value', () => {
    const token = demoSessionToken(PASSWORD);
    expect(token).not.toContain(PASSWORD);
    expect(isValidDemoSession(token, prod)).toBe(true);
    expect(isValidDemoSession('demo', prod)).toBe(false);
    expect(isValidDemoSession(undefined, prod)).toBe(false);
  });

  it('keeps the labelled any-password stub locally', () => {
    const env = { NODE_ENV: 'development' } as NodeJS.ProcessEnv;
    expect(demoLoginEnabled(env)).toBe(true);
    expect(isValidDemoPassword('anything', env)).toBe(true);
    expect(isValidDemoSession('demo', env)).toBe(true);
  });
});
