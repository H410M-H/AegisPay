#!/usr/bin/env node
/**
 * Container health check for the Syncbay image (see Dockerfile).
 * HTTP services answer /healthz on the platform-assigned PORT; the worker
 * has no HTTP surface and sets AEGIS_NO_HTTP=1, which reports healthy while
 * the process is alive (the platform restarts it if it exits).
 */
if (process.env.AEGIS_NO_HTTP === '1') {
  process.exit(0);
}

const port = process.env.PORT || process.env.API_PORT || '4000';
const path = process.env.HEALTHCHECK_PATH || '/healthz';

try {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    signal: AbortSignal.timeout(4000),
  });
  process.exit(res.ok ? 0 : 1);
} catch {
  process.exit(1);
}
