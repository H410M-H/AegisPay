import { buildSimulatorApp } from './app.js';
import { loadSimulatorConfig } from './config.js';

const config = loadSimulatorConfig();
const app = await buildSimulatorApp({
  signingSecret: config.signingSecret,
  callbackUrl: config.callbackUrl,
  logger: {
    level: config.logLevel,
    redact: { paths: ['req.headers["x-partner-signature"]'], censor: '[redacted]' },
  },
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.port, host: config.host });
app.log.info({ callbackUrl: config.callbackUrl }, 'simulator ready');
