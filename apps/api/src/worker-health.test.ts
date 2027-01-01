import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createWorkerHealthServer, resolveWorkerHealthPort } from './worker-health.js';

describe('worker health listener', () => {
  it('defaults to 4001 and lets platform PORT win', () => {
    expect(resolveWorkerHealthPort({})).toBe(4001);
    expect(resolveWorkerHealthPort({ WORKER_PORT: '4101' })).toBe(4101);
    expect(resolveWorkerHealthPort({ PORT: '10001', WORKER_PORT: '4101' })).toBe(10001);
    expect(() => resolveWorkerHealthPort({ PORT: 'nope' })).toThrow(/invalid worker health port/);
  });

  it('serves /healthz and /readyz on the bound port', async () => {
    let ready = true;
    const server = createWorkerHealthServer(async () => {
      if (!ready) throw new Error('db down');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const health = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ status: 'ok' });

      const readyz = await fetch(`http://127.0.0.1:${port}/readyz`);
      expect(readyz.status).toBe(200);

      ready = false;
      const unavailable = await fetch(`http://127.0.0.1:${port}/readyz`);
      expect(unavailable.status).toBe(503);

      const missing = await fetch(`http://127.0.0.1:${port}/nope`);
      expect(missing.status).toBe(404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
