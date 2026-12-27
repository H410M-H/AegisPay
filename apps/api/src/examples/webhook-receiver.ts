/**
 * Example webhook receiver (Slice 1 step 5 demo).
 *
 *   WEBHOOK_SECRET=whsec_… pnpm --filter @aegis/api example:webhook-receiver
 *
 * Register http://127.0.0.1:4020/webhooks as a test-mode webhook endpoint,
 * pay through the simulator, and watch the signed event arrive. Signature
 * verification and event-id dedupe live in modules/events/receiver.ts --
 * copy that helper into a real integration and persist processed event ids
 * with the state change they drive.
 */
import { createExampleWebhookReceiver } from '../modules/events/index.js';

const secret = process.env.WEBHOOK_SECRET;
if (!secret) {
  console.error('Set WEBHOOK_SECRET to the whsec_… secret shown at endpoint creation.');
  process.exit(1);
}
const port = Number(process.env.WEBHOOK_RECEIVER_PORT ?? 4020);

const receiver = createExampleWebhookReceiver({
  secret,
  onEvent: (event) => {
    console.warn(
      JSON.stringify({
        level: 'info',
        msg: 'webhook received',
        id: event.id,
        type: event.type,
        data: event.data,
      }),
    );
  },
});

const address = await receiver.listen(port);
console.warn(
  JSON.stringify({
    level: 'info',
    msg: 'example webhook receiver listening',
    url: `${address}/webhooks`,
  }),
);
process.on('SIGINT', () => void receiver.close().then(() => process.exit(0)));
process.on('SIGTERM', () => void receiver.close().then(() => process.exit(0)));
