#!/usr/bin/env node
/**
 * `pnpm demo` — Slice 1 step 7 one-command demo (simulator only).
 *
 * From a clean clone this script:
 *   1. installs dependencies if node_modules is missing, then builds;
 *   2. brings up Postgres — `docker compose up -d postgres` (Postgres
 *      only, never the full stack) when Docker is available and no
 *      DATABASE_URL was supplied; otherwise it uses DATABASE_URL /
 *      a local PostgreSQL and says exactly what to do if neither works;
 *   3. resets, migrates and seeds the demo database (destructive: the
 *      database name must look like a dev/demo/test database unless
 *      DEMO_ALLOW_RESET=1 is set), capturing the seeded test API key;
 *   4. starts the API, webhook worker, payment simulator, hosted
 *      checkout and dashboard;
 *   5. registers a webhook endpoint pointing at an in-process receiver
 *      that verifies the HMAC signature and dedupes by event id (the
 *      same obligations as apps/api/src/examples/webhook-receiver.ts);
 *   6. runs one scripted payment end to end plus the four Slice 1
 *      safety scenarios, printing PASS/FAIL for each:
 *        a. duplicate partner notification x5 (2 parallel)
 *           -> exactly one ledger entry, one webhook event/delivery;
 *        b. forged partner signature -> 401, no state change;
 *        c. unknown partner reference -> suspense, flagged;
 *        d. idempotent intent replay -> byte-identical response
 *           (and same key + different body -> 409);
 *   7. prints the URLs and the test key, then keeps the services
 *      running until Ctrl-C so the dashboard/checkout can be opened.
 *
 * Flags / environment:
 *   --check            exit after the scenarios (0 = all pass, 1 = any
 *                      fail) instead of keeping the services running;
 *                      use this in CI or scripts.
 *   --keep-running     keep services up even if a scenario failed.
 *   DATABASE_URL       use this Postgres and skip Docker entirely.
 *   DEMO_ALLOW_RESET=1 allow resetting a database whose name does not
 *                      contain dev/demo/test.
 *   API_PORT / CHECKOUT_PORT / DASHBOARD_PORT / WEBHOOK_RECEIVER_PORT
 *                      override the default ports (4000/3002/3000/4020);
 *                      SIMULATOR_URL overrides the simulator address.
 *
 * This is a test-mode demo against the in-repo simulator. No real
 * partner, no Raast connection and no real money is involved.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const keepRunning = args.has('--keep-running');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

/* ------------------------------------------------------------------ */
/* Environment: .env.example defaults < .env < shell environment.      */
/* The example file is the single source for the local-dev defaults   */
/* (database URL, simulator secret, pepper), so the demo can never    */
/* drift from the documented first run.                               */
/* ------------------------------------------------------------------ */

function parseEnvFile(path) {
  const values = {};
  if (!existsSync(path)) return values;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

const exampleEnv = parseEnvFile(join(repoRoot, '.env.example'));
const dotEnv = parseEnvFile(join(repoRoot, '.env'));
const env = { ...exampleEnv, ...dotEnv, ...process.env };
const databaseUrlExplicit = Boolean(process.env.DATABASE_URL ?? dotEnv.DATABASE_URL);

if (env.NODE_ENV === 'production') {
  console.error('pnpm demo is a test-mode demo and refuses to run with NODE_ENV=production.');
  process.exit(1);
}

const apiPort = Number(env.API_PORT ?? 4000);
const checkoutPort = Number(env.CHECKOUT_PORT ?? 3002);
const dashboardPort = Number(env.DASHBOARD_PORT ?? 3000);
const receiverPort = Number(env.WEBHOOK_RECEIVER_PORT ?? 4020);
const apiUrl = `http://127.0.0.1:${apiPort}`;
const simulatorUrl = (env.SIMULATOR_URL ?? 'http://127.0.0.1:4010').replace(/\/+$/, '');
const simulatorPort = Number(new URL(simulatorUrl).port || 4010);
const checkoutUrl = `http://127.0.0.1:${checkoutPort}`;
const dashboardUrl = `http://127.0.0.1:${dashboardPort}`;
const receiverUrl = `http://127.0.0.1:${receiverPort}/webhooks`;
const databaseUrl = env.DATABASE_URL;

const childEnv = {
  ...env,
  NODE_ENV: 'development',
  DATABASE_URL: databaseUrl,
  API_PORT: String(apiPort),
  API_HOST: '127.0.0.1',
  API_URL: apiUrl,
  SIMULATOR_URL: simulatorUrl,
  PUBLIC_CHECKOUT_BASE_URL: checkoutUrl,
  LOG_LEVEL: env.DEMO_LOG_LEVEL ?? 'warn',
  WORKER_POLL_MS: '250',
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function step(message) {
  console.log(`\n==> ${message}`);
}

/** Run a command to completion, streaming output; returns stdout. */
function run(command, commandArgs, { capture = false } = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: repoRoot,
    env: childEnv,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (capture) {
      process.stdout.write(result.stdout ?? '');
      process.stderr.write(result.stderr ?? '');
    }
    throw new Error(`${command} ${commandArgs.join(' ')} exited with ${result.status}`);
  }
  return result.stdout ?? '';
}

function commandWorks(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { cwd: repoRoot, stdio: 'ignore' });
  return !result.error && result.status === 0;
}

function tcpReachable(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function waitForTcp(host, port, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await tcpReachable(host, port)) return;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${label} at ${host}:${port}`);
}

async function waitForHttp(url, label, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      await res.text();
      if (res.status === 200) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${label} at ${url} (last: ${lastError})`);
}

/** JSON request helper returning status, headers, raw text and parsed body. */
async function request(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response: callers assert on status/text.
  }
  return { status: res.status, headers: res.headers, text, json };
}

/** Minor units from the API are a JSON integer or a decimal string. */
function minor(value) {
  return BigInt(value);
}

/* ------------------------------------------------------------------ */
/* Child services                                                      */
/* ------------------------------------------------------------------ */

const children = [];

function startService(name, command, commandArgs, extraEnv = {}) {
  const child = spawn(command, commandArgs, {
    cwd: repoRoot,
    env: { ...childEnv, ...extraEnv },
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logTail = [];
  const collect = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) logTail.push(line);
    }
    while (logTail.length > 200) logTail.shift();
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.on('error', (err) => logTail.push(`spawn error: ${err.message}`));
  children.push({ name, child, logTail });
  return child;
}

function stopServices() {
  for (const { child } of children) {
    if (child.exitCode !== null || child.killed) continue;
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {
      // Already gone.
    }
  }
}

function printServiceLogs() {
  for (const { name, logTail } of children) {
    if (logTail.length === 0) continue;
    console.error(`\n--- last log lines from ${name} ---`);
    console.error(logTail.slice(-30).join('\n'));
  }
}

/* ------------------------------------------------------------------ */
/* Webhook receiver (verifies signature, dedupes by event id)          */
/* ------------------------------------------------------------------ */

const receivedEvents = [];
let invalidSignatures = 0;
let receiverSecret = null;

function verifyWebhook(header, rawBody) {
  if (!header || !receiverSecret) return false;
  let timestamp;
  let signature;
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) return false;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') timestamp = value;
    if (key === 'v1') signature = value;
  }
  if (!timestamp || !/^[0-9a-f]{64}$/.test(signature ?? '')) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;
  const expected = createHmac('sha256', receiverSecret).update(`${timestamp}.${rawBody}`).digest();
  const presented = Buffer.from(signature, 'hex');
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

const receiver = createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const rawBody = Buffer.concat(chunks).toString('utf8');
    if (!verifyWebhook(req.headers['aegispay-signature'], rawBody)) {
      invalidSignatures += 1;
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_signature' }));
      return;
    }
    const event = JSON.parse(rawBody);
    const duplicate = receivedEvents.some((seen) => seen.id === event.id);
    if (!duplicate) receivedEvents.push(event);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ received: true, duplicate }));
  });
});

async function waitForEvent(predicate, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = receivedEvents.find(predicate);
    if (found) return found;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for webhook event: ${label}`);
}

/* ------------------------------------------------------------------ */
/* Scenario bookkeeping                                                */
/* ------------------------------------------------------------------ */

const results = [];

async function scenario(name, fn) {
  const checks = [];
  const check = (label, condition, detail = '') => {
    checks.push({ label, ok: Boolean(condition), detail });
    if (!condition) throw new Error(`${label}${detail ? ` — ${detail}` : ''}`);
  };
  try {
    await fn(check);
    results.push({ name, ok: true, checks });
    console.log(`PASS  ${name}`);
    for (const { label, detail } of checks) {
      console.log(`      ✓ ${label}${detail ? ` (${detail})` : ''}`);
    }
  } catch (err) {
    results.push({ name, ok: false, checks });
    console.log(`FAIL  ${name}`);
    for (const { label, detail, ok } of checks) {
      console.log(`      ${ok ? '✓' : '✗'} ${label}${detail ? ` (${detail})` : ''}`);
    }
    console.log(`      ✗ ${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

let testKey = null;
let scriptedCheckoutUrl = null;

async function main() {
  console.log('AegisPay Slice 1 demo — test mode, in-repo simulator only.');
  console.log('No real partner, no Raast connection, no real money.');

  // Ports must be free, otherwise health checks could hit a stale stack
  // and the demo would report on somebody else's database.
  for (const [label, port] of [
    ['API', apiPort],
    ['simulator', simulatorPort],
    ['checkout', checkoutPort],
    ['dashboard', dashboardPort],
    ['webhook receiver', receiverPort],
  ]) {
    if (await tcpReachable('127.0.0.1', port, 300)) {
      throw new Error(
        `Port ${port} (${label}) is already in use. Stop the other process or ` +
          'override the port (API_PORT / SIMULATOR_URL / CHECKOUT_PORT / ' +
          'DASHBOARD_PORT / WEBHOOK_RECEIVER_PORT).',
      );
    }
  }

  if (!existsSync(join(repoRoot, 'node_modules'))) {
    step('Installing dependencies (pnpm install --frozen-lockfile)');
    run(pnpm, ['install', '--frozen-lockfile']);
  }

  step('Building workspace (pnpm build)');
  run(pnpm, ['build']);

  /* Postgres ------------------------------------------------------- */
  const db = new URL(databaseUrl);
  const dbHost = db.hostname || 'localhost';
  const dbPort = Number(db.port || 5432);
  const dbName = db.pathname.replace(/^\//, '');

  if (!/(dev|demo|test)/i.test(dbName) && env.DEMO_ALLOW_RESET !== '1') {
    throw new Error(
      `Refusing to reset database "${dbName}": the demo drops and recreates it. ` +
        'Point DATABASE_URL at a dev/demo/test database, or set DEMO_ALLOW_RESET=1 ' +
        'if you really mean it.',
    );
  }

  if (databaseUrlExplicit) {
    step(`Using DATABASE_URL from the environment (${dbHost}:${dbPort}/${dbName}); Docker skipped`);
    if (!(await tcpReachable(dbHost, dbPort, 3000))) {
      throw new Error(
        `Postgres is not reachable at ${dbHost}:${dbPort}. Start it, or unset ` +
          'DATABASE_URL to let the demo use Docker / the local default.',
      );
    }
  } else if (
    commandWorks('docker', ['--version']) &&
    commandWorks('docker', ['compose', 'version'])
  ) {
    step('Starting Postgres only via Docker Compose');
    run('docker', ['compose', '-f', 'infra/compose/docker-compose.yml', 'up', '-d', 'postgres']);
    await waitForTcp(dbHost, dbPort, 60_000, 'Postgres');
  } else {
    step(`Docker not available; using local Postgres at ${dbHost}:${dbPort}/${dbName}`);
    if (!(await tcpReachable(dbHost, dbPort, 3000))) {
      throw new Error(
        [
          `No Docker and no local Postgres reachable at ${dbHost}:${dbPort}. Pick one:`,
          '  1. Install Docker, then re-run `pnpm demo` (it starts Postgres only), or',
          '  2. Start a local PostgreSQL 16 with the user/password/database from',
          '     .env.example, then re-run `pnpm demo`, or',
          '  3. Point DATABASE_URL at any reachable Postgres with a dev/demo/test',
          '     database name:  DATABASE_URL=postgres://…/aegis_demo pnpm demo',
        ].join('\n'),
      );
    }
  }

  step('Resetting, migrating and seeding the demo database');
  run(pnpm, ['db:reset']);
  run(pnpm, ['db:migrate']);
  const seedOutput = run(pnpm, ['db:seed'], { capture: true });
  process.stdout.write(seedOutput);
  const keyMatch = seedOutput.match(/sk_test_[0-9a-f]{60}/);
  if (!keyMatch) {
    throw new Error('Seed did not print a test API key; cannot continue the demo.');
  }
  testKey = keyMatch[0];

  /* Services ------------------------------------------------------- */
  step('Starting API, worker, simulator, checkout and dashboard');
  startService('api', process.execPath, ['apps/api/dist/main.js']);
  startService('worker', process.execPath, ['apps/api/dist/worker.js']);
  startService('simulator', process.execPath, ['apps/simulator/dist/main.js']);
  startService('checkout', pnpm, [
    '--filter',
    '@aegis/web-checkout',
    'exec',
    'next',
    'start',
    '-p',
    String(checkoutPort),
    '-H',
    '127.0.0.1',
  ]);
  startService(
    'dashboard',
    pnpm,
    [
      '--filter',
      '@aegis/web-dashboard',
      'exec',
      'next',
      'start',
      '-p',
      String(dashboardPort),
      '-H',
      '127.0.0.1',
    ],
    { AEGISPAY_API_KEY: testKey },
  );
  await new Promise((resolve) => receiver.listen(receiverPort, '127.0.0.1', resolve));

  await waitForHttp(`${apiUrl}/healthz`, 'API');
  await waitForHttp(`${simulatorUrl}/healthz`, 'simulator');
  await waitForHttp(`${checkoutUrl}/`, 'checkout');
  await waitForHttp(`${dashboardUrl}/login`, 'dashboard');
  console.log('All services healthy.');

  /* API helpers bound to the seeded key ---------------------------- */
  const auth = { authorization: `Bearer ${testKey}` };
  const api = (path, options = {}) =>
    request(`${apiUrl}${path}`, { ...options, headers: { ...auth, ...(options.headers ?? {}) } });

  const createIntent = (amountMinor, idempotencyKey, orderReference) =>
    api('/v1/payment_intents', {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey },
      body: { amount: amountMinor, currency: 'PKR', order_reference: orderReference },
    });

  const getIntent = async (id) => (await api(`/v1/payment_intents/${id}`)).json;
  const ledgerEntries = async (id) =>
    (await api(`/v1/payment_intents/${id}/ledger_postings`)).json.data;
  const deliveries = async (id) =>
    (await api(`/v1/payment_intents/${id}/webhook_deliveries`)).json.data;
  const payableBalance = async () => {
    const { json } = await api('/v1/balances');
    const row = json.data.find(
      (b) => b.account_kind === 'merchant_payable' && b.currency === 'PKR',
    );
    return row ? minor(row.amount) : 0n;
  };
  const simulatePay = (body) => request(`${simulatorUrl}/pay`, { method: 'POST', body });

  async function waitForDelivery(id, label) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const rows = await deliveries(id);
      const done = rows.find((d) => d.status === 'succeeded');
      if (done) return { rows, done };
      await sleep(250);
    }
    throw new Error(`Timed out waiting for webhook delivery: ${label}`);
  }

  // Webhook endpoint first, so the scripted payment's event is delivered
  // to the receiver above and signature-verified there.
  const endpoint = await api('/v1/webhook_endpoints', {
    method: 'POST',
    body: {
      url: receiverUrl,
      description: 'pnpm demo receiver',
      enabled_events: ['payment_intent.succeeded'],
    },
  });
  if (endpoint.status !== 201 || !endpoint.json?.secret) {
    throw new Error(`Webhook endpoint creation failed: HTTP ${endpoint.status} ${endpoint.text}`);
  }
  receiverSecret = endpoint.json.secret;

  const runId = randomUUID().slice(0, 8);

  /* Scripted payment ------------------------------------------------ */
  step('Scripted payment + safety scenarios');
  await scenario(
    'scripted payment: intent -> checkout -> simulator -> ledger -> webhook',
    async (check) => {
      const amount = 250_000; // PKR 2,500.00 in minor units
      const created = await createIntent(amount, `demo-${runId}-main`, `demo-order-${runId}`);
      check('payment intent created', created.status === 201, `HTTP ${created.status}`);
      const intent = created.json;
      scriptedCheckoutUrl = `${checkoutUrl}/pay/${intent.id}`;
      check('intent starts requires_payment', intent.status === 'requires_payment');
      check('checkout URL issued', typeof intent.checkout_url === 'string', intent.checkout_url);

      const session = await request(`${apiUrl}/v1/checkout/${intent.id}`);
      check(
        'public checkout session shows amount + merchant',
        session.status === 200 &&
          minor(session.json.amount) === BigInt(amount) &&
          Boolean(session.json.merchant_name),
        `${session.json.merchant_name}, ${session.json.amount} minor PKR`,
      );

      const balanceBefore = await payableBalance();
      const paid = await simulatePay({
        partner_reference: intent.partner_reference,
        amount,
        currency: 'PKR',
      });
      const delivery = paid.json?.deliveries?.[0];
      check(
        'simulator callback applied',
        paid.status === 200 && delivery?.status === 200 && delivery.body?.disposition === 'applied',
        `disposition=${delivery?.body?.disposition}`,
      );

      const after = await getIntent(intent.id);
      check('intent succeeded', after.status === 'succeeded');

      const entries = await ledgerEntries(intent.id);
      check('exactly one ledger entry', entries.length === 1, `${entries.length} entr(ies)`);
      const postings = entries[0].postings;
      const sum = postings.reduce((total, p) => total + minor(p.amount), 0n);
      check(
        'ledger postings balance to zero',
        sum === 0n,
        `${postings.length} postings, sum=${sum}`,
      );
      const kinds = postings
        .map((p) => p.account_kind)
        .sort()
        .join(',');
      check(
        'postings cover clearing, payable and fee',
        kinds.includes('partner_clearing') &&
          kinds.includes('merchant_payable') &&
          kinds.includes('platform_fee'),
        kinds,
      );
      const payableLeg = postings
        .filter((p) => p.account_kind === 'merchant_payable')
        .reduce((total, p) => total + minor(p.amount), 0n);
      const balanceAfter = await payableBalance();
      // Payable legs are credits (negative); the normal-direction balance
      // rises by gross - fee, i.e. exactly -(sum of payable legs).
      check(
        'merchant payable balance rose by gross minus fee',
        balanceAfter - balanceBefore === -payableLeg && balanceAfter - balanceBefore > 0n,
        `delta=${balanceAfter - balanceBefore} minor PKR on gross ${amount}`,
      );

      const event = await waitForEvent(
        (e) => e.type === 'payment_intent.succeeded' && JSON.stringify(e.data).includes(intent.id),
        'payment_intent.succeeded',
      );
      check('signed webhook received + verified by receiver', Boolean(event.id), event.id);
      check('no invalid webhook signatures', invalidSignatures === 0);
      const { done } = await waitForDelivery(intent.id, 'scripted payment');
      check(
        'webhook delivery recorded succeeded',
        done.response_status === 200 && done.attempts >= 1,
        `attempts=${done.attempts}, response=${done.response_status}`,
      );
    },
  );

  /* Safety scenario a: duplicate x5 --------------------------------- */
  await scenario(
    'safety: duplicate notification x5 (2 parallel) -> one entry, one event',
    async (check) => {
      const amount = 100_000;
      const created = await createIntent(amount, `demo-${runId}-dup`, `demo-dup-${runId}`);
      const intent = created.json;
      const balanceBefore = await payableBalance();

      const paid = await simulatePay({
        partner_reference: intent.partner_reference,
        amount,
        currency: 'PKR',
        faults: { duplicate: 5, parallel: 2 },
      });
      const deliveriesFromSim = paid.json?.deliveries ?? [];
      check(
        'all 5 deliveries answered 200',
        deliveriesFromSim.every((d) => d.status === 200),
      );
      const applied = deliveriesFromSim.filter((d) => d.body?.duplicate === false);
      const duplicates = deliveriesFromSim.filter((d) => d.body?.duplicate === true);
      check(
        'exactly one applied, four duplicates',
        applied.length === 1 && duplicates.length === 4,
        `applied=${applied.length}, duplicate=${duplicates.length}`,
      );

      const entries = await ledgerEntries(intent.id);
      check('exactly one ledger entry', entries.length === 1, `${entries.length} entr(ies)`);
      const sum = entries[0].postings.reduce((total, p) => total + minor(p.amount), 0n);
      check('ledger postings balance to zero', sum === 0n);

      await waitForEvent(
        (e) => e.type === 'payment_intent.succeeded' && JSON.stringify(e.data).includes(intent.id),
        'duplicate-scenario webhook',
      );
      await sleep(1500); // let any erroneous extra delivery land before counting
      const eventsForIntent = receivedEvents.filter((e) =>
        JSON.stringify(e.data).includes(intent.id),
      );
      check('exactly one webhook event received', eventsForIntent.length === 1);
      const { rows } = await waitForDelivery(intent.id, 'duplicate scenario');
      check('exactly one webhook delivery row', rows.length === 1, `${rows.length} row(s)`);

      const payableLeg = entries[0].postings
        .filter((p) => p.account_kind === 'merchant_payable')
        .reduce((total, p) => total + minor(p.amount), 0n);
      const balanceAfter = await payableBalance();
      check(
        'balance credited once, not five times',
        balanceAfter - balanceBefore === -payableLeg && balanceAfter - balanceBefore > 0n,
        `delta=${balanceAfter - balanceBefore} minor PKR on gross ${amount}`,
      );
    },
  );

  /* Safety scenario b: forged signature ------------------------------ */
  await scenario('safety: forged signature -> 401, no state change', async (check) => {
    const amount = 75_000;
    const created = await createIntent(amount, `demo-${runId}-forged`, `demo-forged-${runId}`);
    const intent = created.json;
    const balanceBefore = await payableBalance();

    const paid = await simulatePay({
      partner_reference: intent.partner_reference,
      amount,
      currency: 'PKR',
      faults: { forged: true },
    });
    const delivery = paid.json?.deliveries?.[0];
    check('forged callback rejected 401', delivery?.status === 401, `HTTP ${delivery?.status}`);

    const after = await getIntent(intent.id);
    check('intent untouched (still requires_payment)', after.status === 'requires_payment');
    const entries = await ledgerEntries(intent.id);
    check('no ledger entry written', entries.length === 0);
    const balanceAfter = await payableBalance();
    check('balance unchanged', balanceAfter === balanceBefore);
  });

  /* Safety scenario c: unknown reference ----------------------------- */
  await scenario('safety: unknown reference -> suspense, flagged', async (check) => {
    const balanceBefore = await payableBalance();
    const listBefore = (await api('/v1/payment_intents?limit=100')).json.data.length;

    const paid = await simulatePay({
      amount: 50_000,
      currency: 'PKR',
      faults: { unknown_reference: true },
    });
    const delivery = paid.json?.deliveries?.[0];
    check(
      'unknown reference parked in suspense',
      delivery?.status === 200 && delivery.body?.disposition === 'suspense_unknown_reference',
      `disposition=${delivery?.body?.disposition}`,
    );
    check('suspense receipt flagged for operations', delivery.body?.flagged === true);
    check('no payment intent attached', delivery.body?.payment_intent_id === null);

    const balanceAfter = await payableBalance();
    check('merchant balance unchanged', balanceAfter === balanceBefore);
    const listAfter = (await api('/v1/payment_intents?limit=100')).json.data.length;
    check('no intent invented', listAfter === listBefore);
  });

  /* Safety scenario d: idempotent replay ----------------------------- */
  await scenario('safety: idempotent intent replay -> identical response', async (check) => {
    const key = `demo-${runId}-replay`;
    const first = await createIntent(60_000, key, `demo-replay-${runId}`);
    const second = await createIntent(60_000, key, `demo-replay-${runId}`);
    check('both requests succeed', first.status === 201 && second.status === 201);
    check('replay body byte-identical', first.text === second.text);
    check(
      'replay marked Idempotent-Replayed',
      second.headers.get('idempotent-replayed') === 'true',
    );
    check('same intent id', first.json.id === second.json.id, first.json.id);

    const conflict = await createIntent(61_000, key, `demo-replay-${runId}`);
    check('same key + different body -> 409', conflict.status === 409, `HTTP ${conflict.status}`);
  });

  /* Summary ---------------------------------------------------------- */
  const failed = results.filter((r) => !r.ok);
  console.log('\n============================================================');
  console.log(
    `Demo result: ${results.length - failed.length}/${results.length} scenarios passed` +
      (failed.length ? ` — FAILED: ${failed.map((r) => r.name).join('; ')}` : ''),
  );
  console.log('============================================================');
  console.log(
    `Dashboard:  ${dashboardUrl}  (demo login stub: demo@demo-store.example, any password)`,
  );
  console.log(`Checkout:   ${scriptedCheckoutUrl ?? checkoutUrl}  (scripted payment)`);
  console.log(`API:        ${apiUrl}  (health: ${apiUrl}/healthz)`);
  console.log(`Simulator:  ${simulatorUrl}  (POST /pay, test partner only)`);
  console.log(
    `Webhooks:   receiver at ${receiverUrl} (${receivedEvents.length} event(s) verified)`,
  );
  console.log(`Test key:   ${testKey}`);
  console.log('Reminder:   simulator only — no real partner, Raast link or money movement.');

  return failed.length === 0;
}

let shuttingDown = false;
function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopServices();
  receiver.close(() => process.exit(exitCode));
  setTimeout(() => process.exit(exitCode), 3000).unref();
}

process.on('SIGINT', () => {
  console.log('\nStopping demo services…');
  shutdown(0);
});
process.on('SIGTERM', () => shutdown(0));

main()
  .then((allPassed) => {
    if (checkOnly || (!allPassed && !keepRunning)) {
      if (!allPassed) printServiceLogs();
      shutdown(allPassed ? 0 : 1);
      return;
    }
    console.log('\nServices are running. Press Ctrl-C to stop.');
  })
  .catch((err) => {
    console.error(`\nDemo failed: ${err instanceof Error ? err.message : String(err)}`);
    printServiceLogs();
    shutdown(1);
  });
