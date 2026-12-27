import { createServer, type Server } from 'node:http';
import {
  WEBHOOK_SIGNATURE_HEADER,
  verifyWebhookSignature,
  type WebhookSignatureResult,
} from './signature.js';

/**
 * Example webhook receiver helper (Slice 1 step 5) -- the published recipe
 * merchants copy. It demonstrates the three receiver obligations:
 *
 *   1. Verify the HMAC signature over the RAW request bytes before parsing
 *      JSON, with the endpoint secret and a timestamp tolerance window.
 *      A tampered body or forged signature is rejected (400) and the
 *      handler never runs.
 *   2. Dedupe by event id: delivery is at-least-once, so the same evt_…
 *      may arrive again (e.g. the worker was killed after delivery but
 *      before ack). A duplicate is acknowledged 200 without re-running
 *      the handler, so the worker stops retrying.
 *   3. Acknowledge fast with 2xx only after the event is durably recorded;
 *      anything else is retried with backoff and eventually dead-lettered.
 *
 * The in-memory dedupe set is for the demo; production receivers persist
 * processed event ids alongside the state change they drive.
 */

export interface ReceivedWebhookEvent {
  id: string;
  type: string;
  livemode: boolean;
  created: number;
  data: Record<string, unknown>;
}

export type WebhookHandler = (event: ReceivedWebhookEvent) => void | Promise<void>;

export interface ExampleReceiverOptions {
  /** The whsec_… secret shown once at endpoint creation. */
  secret: string;
  onEvent: WebhookHandler;
  /** Clock injection for tests; defaults to wall time. */
  now?: () => Date;
  toleranceSeconds?: number;
}

export interface ExampleReceiver {
  server: Server;
  /** Event ids already handled (the dedupe ledger). */
  processedEventIds: Set<string>;
  listen(port?: number, host?: string): Promise<string>;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1_048_576;

export function createExampleWebhookReceiver(opts: ExampleReceiverOptions): ExampleReceiver {
  const processedEventIds = new Set<string>();
  const now = opts.now ?? (() => new Date());

  const server = createServer((req, res) => {
    const reply = (status: number, body: Record<string, unknown>) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

    const chunks: Buffer[] = [];
    let received = 0;
    req.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_BODY_BYTES) {
        reply(413, { error: 'payload_too_large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      void (async () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const header = req.headers[WEBHOOK_SIGNATURE_HEADER];
        const verification: WebhookSignatureResult = verifyWebhookSignature({
          header: typeof header === 'string' ? header : undefined,
          rawBody,
          secret: opts.secret,
          now: now(),
          ...(opts.toleranceSeconds !== undefined
            ? { toleranceSeconds: opts.toleranceSeconds }
            : {}),
        });
        if (!verification.ok) {
          // Tampered/forged/stale: reject, handler never runs.
          return reply(400, { error: 'invalid_signature', reason: verification.reason });
        }
        let event: ReceivedWebhookEvent;
        try {
          event = JSON.parse(rawBody) as ReceivedWebhookEvent;
        } catch {
          return reply(400, { error: 'invalid_json' });
        }
        if (typeof event.id !== 'string' || typeof event.type !== 'string') {
          return reply(400, { error: 'invalid_event' });
        }
        if (processedEventIds.has(event.id)) {
          // At-least-once redelivery: ack so retries stop, do not re-handle.
          return reply(200, { received: true, duplicate: true });
        }
        try {
          await opts.onEvent(event);
        } catch {
          // Not recorded as processed: the worker's retry gets another go.
          return reply(500, { error: 'handler_failed' });
        }
        processedEventIds.add(event.id);
        return reply(200, { received: true, duplicate: false });
      })();
    });
  });

  return {
    server,
    processedEventIds,
    listen: (port = 4020, host = '127.0.0.1') =>
      new Promise<string>((resolve) => {
        server.listen(port, host, () => {
          const address = server.address();
          const boundPort = typeof address === 'object' && address ? address.port : port;
          resolve(`http://${host}:${boundPort}`);
        });
      }),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
