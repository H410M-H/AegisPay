import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const productionSecrets = {
  NODE_ENV: 'production',
  API_KEY_PEPPER: 'a-long-random-production-pepper-value',
  SIMULATOR_SIGNING_SECRET: 'a-long-random-production-signing-secret',
  DATA_KEY: 'ab'.repeat(32),
} as const;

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
