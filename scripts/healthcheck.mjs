#!/usr/bin/env node
/**
 * Container health check for the Syncbay image (see Dockerfile).
 * Every service, worker included, answers /healthz on its declared port
 * (worker default 4001; platform PORT wins).
 */

const port = process.env.PORT || process.env.WORKER_PORT || process.env.API_PORT || '4000';
const path = process.env.HEALTHCHECK_PATH || '/healthz';

try {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    signal: AbortSignal.timeout(4000),
  });
  process.exit(res.ok ? 0 : 1);
} catch {
  process.exit(1);
}
