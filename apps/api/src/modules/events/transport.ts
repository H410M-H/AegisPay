import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { OpMode } from '../../lib/db-types.js';
import { resolveWebhookHost, type HostResolver } from './ssrf.js';

/**
 * Webhook HTTP transport (Slice 1 step 5).
 *
 * Deliberately NOT global fetch: the request is made with a pinned DNS
 * lookup that only ever returns addresses resolveWebhookHost already
 * validated as public, so DNS rebinding between the SSRF check and the
 * connect cannot redirect the worker at a private address. TLS still
 * verifies against the original hostname (servername). Redirects are not
 * followed -- a 3xx is a failed delivery, retried like any other non-2xx,
 * never a bounce to an unvalidated target. Response bodies are read only
 * up to a small cap for the delivery log excerpt.
 */

export interface WebhookTransportRequest {
  url: URL;
  mode: OpMode;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

export interface WebhookTransportResponse {
  status: number;
  /** Response body excerpt (capped), for the delivery log. */
  body: string;
}

export type WebhookTransport = (req: WebhookTransportRequest) => Promise<WebhookTransportResponse>;

const MAX_RESPONSE_BYTES = 4096;

export function createPinnedTransport(resolver?: HostResolver): WebhookTransport {
  return async ({ url, mode, body, headers, timeoutMs }) => {
    const addresses = await resolveWebhookHost(url, mode, resolver);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isHttps = url.protocol === 'https:';
    const doRequest = isHttps ? httpsRequest : httpRequest;

    return new Promise<WebhookTransportResponse>((resolve, reject) => {
      const req = doRequest(
        {
          protocol: url.protocol,
          hostname,
          port: url.port ? Number(url.port) : isHttps ? 443 : 80,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          headers: { ...headers, 'content-length': Buffer.byteLength(body) },
          timeout: timeoutMs,
          // Pin resolution to the validated addresses. Node calls this
          // instead of DNS; returning anything else would defeat the SSRF
          // check, so the list is closed over from resolveWebhookHost.
          lookup: (_host, options, callback) => {
            const family = isIP(addresses[0]!) === 6 ? 6 : 4;
            if (options.all) {
              callback(
                null,
                addresses.map((address) => ({
                  address,
                  family: isIP(address) === 6 ? 6 : 4,
                })),
              );
            } else {
              callback(null, addresses[0]!, family);
            }
          },
          ...(isHttps && isIP(hostname) === 0 ? { servername: hostname } : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let received = 0;
          res.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received <= MAX_RESPONSE_BYTES) chunks.push(chunk);
            if (received > MAX_RESPONSE_BYTES) res.destroy();
          });
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString('utf8').slice(0, 1024),
            });
          });
          res.on('error', reject);
          res.on('close', () => {
            // 'close' after destroy() for an over-cap body: still a response.
            if (!res.complete && res.statusCode) {
              resolve({
                status: res.statusCode,
                body: Buffer.concat(chunks).toString('utf8').slice(0, 1024),
              });
            }
          });
        },
      );
      req.on('timeout', () => {
        req.destroy(new Error(`Webhook delivery timed out after ${timeoutMs}ms`));
      });
      req.on('error', reject);
      req.end(body);
    });
  };
}

/** Default transport: pinned, SSRF-checked, no redirects. */
export const pinnedWebhookTransport: WebhookTransport = createPinnedTransport();
