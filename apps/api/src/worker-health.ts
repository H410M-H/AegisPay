import { createServer, type Server } from 'node:http';

/**
 * Worker health listener. Syncbay probes the service's declared port
 * (4001) externally; AEGIS_NO_HTTP only skipped the Docker HEALTHCHECK,
 * so the platform probe hit a closed port and marked the worker FAILED.
 * The worker therefore serves /healthz (liveness) and /readyz (database
 * reachable) on PORT, defaulting to 4001, bound to 0.0.0.0.
 */
export function resolveWorkerHealthPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT ?? env.WORKER_PORT;
  const port = raw ? Number(raw) : 4001;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`invalid worker health port: ${raw}`);
  }
  return port;
}

export function createWorkerHealthServer(checkReady: () => Promise<void>): Server {
  return createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/healthz') {
      send(200, { status: 'ok' });
    } else if (req.url === '/readyz') {
      checkReady().then(
        () => send(200, { status: 'ready' }),
        () => send(503, { status: 'unavailable' }),
      );
    } else {
      send(404, { status: 'not_found' });
    }
  });
}
