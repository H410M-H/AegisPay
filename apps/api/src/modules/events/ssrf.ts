import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { OpMode } from '../../lib/db-types.js';

/**
 * SSRF guard for webhook endpoint URLs (Slice 1 step 5, FR-EVT-7).
 *
 * Two layers, both required:
 *   1. validateWebhookUrl -- synchronous, runs at endpoint create/update and
 *      again before every delivery attempt. Scheme, credentials, fragment,
 *      literal-IP and well-known internal hostnames.
 *   2. resolveWebhookHost -- at delivery time, resolves the hostname and
 *      rejects if ANY answer is private/loopback/link-local/reserved, so a
 *      public name cannot point inside. The transport then connects to a
 *      validated address directly (pinned lookup in transport.ts), closing
 *      the DNS-rebinding TOCTOU between check and connect. Redirects are
 *      never followed, so a 3xx cannot bounce the worker somewhere private.
 *
 * Mode rules: live endpoints must be https to a public address. Test mode
 * additionally allows http to loopback only (localhost / 127.0.0.0/8 / ::1)
 * so the demo receiver can run on the developer's machine; private LAN
 * addresses stay blocked in both modes.
 */

export class SsrfBlockedError extends Error {
  readonly code = 'ssrf_blocked';
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

/** [network, prefixLength] ranges that must never receive a webhook. */
const BLOCKED_IPV4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this host on this network"
  ['10.0.0.0', 8], // RFC1918
  ['100.64.0.0', 10], // CGNAT shared address space
  ['127.0.0.0', 8], // loopback (test-mode exception handled by caller)
  ['169.254.0.0', 16], // link-local, incl. cloud metadata 169.254.169.254
  ['172.16.0.0', 12], // RFC1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1 (documentation)
  ['192.88.99.0', 24], // 6to4 relay (deprecated)
  ['192.168.0.0', 16], // RFC1918
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, incl. 255.255.255.255
];

export function isLoopbackIp(ip: string): boolean {
  if (ip === '::1') return true;
  const value = ipv4ToInt(ip);
  return value !== null && value >>> 24 === 127;
}

/** True for private, loopback, link-local, reserved, multicast, documentation. */
export function isBlockedIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const value = ipv4ToInt(ip);
    if (value === null) return true;
    return BLOCKED_IPV4.some(([network, prefix]) => {
      const networkValue = ipv4ToInt(network)!;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (value & mask) === (networkValue & mask);
    });
  }
  if (version === 6) {
    const normalized = ip.toLowerCase();
    // IPv4-mapped / compatible: judge by the embedded IPv4 address.
    const mapped = /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(normalized);
    if (mapped) return isBlockedIp(mapped[1]!);
    if (normalized === '::' || normalized === '::1') return true;
    const firstHextet = Number.parseInt(normalized.split(':')[0] || '0', 16);
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (normalized.startsWith('2001:db8:') || normalized === '2001:db8::') return true; // docs
    if (normalized.startsWith('64:ff9b:')) return true; // NAT64 well-known prefix
    return false;
  }
  return true; // Not an IP at all: fail closed.
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost');
}

function isInternalHostname(hostname: string): boolean {
  return (
    isLoopbackHostname(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.intranet') ||
    hostname.endsWith('.home.arpa') ||
    !hostname.includes('.') // bare intranet name, e.g. "metadata", "postgres"
  );
}

/**
 * Synchronous URL validation. Returns the parsed URL or throws
 * SsrfBlockedError with a merchant-safe message.
 */
export function validateWebhookUrl(rawUrl: string, mode: OpMode): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError('Webhook URL is not a valid URL.');
  }
  if (url.username || url.password) {
    throw new SsrfBlockedError('Webhook URL must not contain credentials.');
  }
  if (url.hash) {
    throw new SsrfBlockedError('Webhook URL must not contain a fragment.');
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const literalIp = isIP(hostname) !== 0;
  const loopback = isLoopbackHostname(hostname) || (literalIp && isLoopbackIp(hostname));

  if (url.protocol === 'http:') {
    if (!(mode === 'test' && loopback)) {
      throw new SsrfBlockedError(
        mode === 'test'
          ? 'Plain http webhook URLs are only allowed to localhost in test mode; use https.'
          : 'Webhook URL must use https.',
      );
    }
  } else if (url.protocol !== 'https:') {
    throw new SsrfBlockedError('Webhook URL must use https.');
  }

  if (literalIp) {
    if (isBlockedIp(hostname) && !(mode === 'test' && loopback)) {
      throw new SsrfBlockedError('Webhook URL points to a non-public IP address.');
    }
  } else if (isInternalHostname(hostname) && !(mode === 'test' && loopback)) {
    throw new SsrfBlockedError('Webhook URL points to an internal hostname.');
  }
  return url;
}

export type HostResolver = (hostname: string) => Promise<Array<{ address: string }>>;

const defaultResolver: HostResolver = async (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

/**
 * Resolve a webhook host at delivery time and return the addresses the
 * transport may connect to. Throws SsrfBlockedError if any answer is
 * non-public (a name that answers both public and private is treated as
 * hostile), or a plain Error on DNS failure (retryable).
 */
export async function resolveWebhookHost(
  url: URL,
  mode: OpMode,
  resolver: HostResolver = defaultResolver,
): Promise<string[]> {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(hostname) !== 0) {
    if (isBlockedIp(hostname) && !(mode === 'test' && isLoopbackIp(hostname))) {
      throw new SsrfBlockedError('Webhook URL points to a non-public IP address.');
    }
    return [hostname];
  }
  const answers = await resolver(hostname);
  if (answers.length === 0) throw new Error(`DNS lookup for ${hostname} returned no addresses`);
  for (const { address } of answers) {
    if (isBlockedIp(address) && !(mode === 'test' && isLoopbackIp(address))) {
      throw new SsrfBlockedError(`Webhook host ${hostname} resolves to a non-public IP address.`);
    }
  }
  return answers.map((a) => a.address);
}
