import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const productionSecrets = {
  NODE_ENV: 'production',
  API_KEY_PEPPER: 'a-long-random-production-pepper-value',
  SIMULATOR_SIGNING_SECRET: 'a-long-random-production-signing-secret',
  DATA_KEY: 'ab'.repeat(32),
} as const;

describe('loadConfig port', () => {
  it('defaults to API_PORT and lets the platform PORT win', () => {
    expect(loadConfig({}).API_PORT).toBe(4000);
    expect(loadConfig({ API_PORT: '4100' }).API_PORT).toBe(4100);
    expect(loadConfig({ API_PORT: '4100', PORT: '10000' }).API_PORT).toBe(10000);
  });
});

describe('loadConfig production guards', () => {
  it('accepts development defaults outside production', () => {
    expect(loadConfig({ NODE_ENV: 'development' }).API_KEY_PEPPER).toMatch(/^dev-only/);
    expect(loadConfig({ NODE_ENV: 'test' }).SIMULATOR_SIGNING_SECRET).toMatch(/^sim-test/);
  });

  it('accepts production with real secrets set', () => {
    expect(loadConfig({ ...productionSecrets }).NODE_ENV).toBe('production');
  });

  it.each([
    ['API_KEY_PEPPER', { API_KEY_PEPPER: undefined }],
    ['SIMULATOR_SIGNING_SECRET', { SIMULATOR_SIGNING_SECRET: undefined }],
    ['DATA_KEY', { DATA_KEY: undefined }],
  ])('refuses production when %s is left at its development default', (name, override) => {
    expect(() => loadConfig({ ...productionSecrets, ...override })).toThrow(
      `${name} must be set in production`,
    );
  });
});

describe('loadConfig bootstrap key', () => {
  it('accepts a well-formed sk_test_ bootstrap key and treats empty as unset', () => {
    const key = `sk_test_${'a'.repeat(60)}`;
    expect(loadConfig({ AEGISPAY_BOOTSTRAP_API_KEY: key }).AEGISPAY_BOOTSTRAP_API_KEY).toBe(key);
    expect(
      loadConfig({ AEGISPAY_BOOTSTRAP_API_KEY: '' }).AEGISPAY_BOOTSTRAP_API_KEY,
    ).toBeUndefined();
  });

  it('rejects a malformed bootstrap key loudly at start-up', () => {
    expect(() => loadConfig({ AEGISPAY_BOOTSTRAP_API_KEY: 'sk_test_short' })).toThrow(
      /exactly 60 lowercase hex/,
    );
    expect(() => loadConfig({ AEGISPAY_BOOTSTRAP_API_KEY: `sk_live_${'a'.repeat(60)}` })).toThrow(
      /exactly 60 lowercase hex/,
    );
  });
});

describe('loadConfig Raast guards', () => {
  it('defaults Raast disabled and accepts test mode with a callback secret', () => {
    expect(loadConfig({}).RAAST_MODE).toBe('disabled');
    expect(
      loadConfig({ RAAST_MODE: 'test', RAAST_CALLBACK_SIGNING_SECRET: 'x'.repeat(32) }).RAAST_MODE,
    ).toBe('test');
  });

  it('refuses test mode without callback secret and live mode without approval/credentials', () => {
    expect(() => loadConfig({ RAAST_MODE: 'test' })).toThrow(/RAAST_CALLBACK_SIGNING_SECRET/);
    expect(() => loadConfig({ RAAST_MODE: 'live' })).toThrow(/RAAST_APPROVAL_REFERENCE/);
  });
});
