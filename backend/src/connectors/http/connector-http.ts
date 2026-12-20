import { lookup as lookupCallback, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

export class ConnectorRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ConnectorRequestError';
  }
}

export type QueryScalar = string | number | boolean | undefined | null;
export type QueryValue = QueryScalar | QueryScalar[];

export interface ConnectorRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  query?: Record<string, QueryValue>;
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as application/x-www-form-urlencoded. */
  form?: Record<string, QueryScalar>;
  /** Basic auth as [username, password]. */
  basicAuth?: [string, string];
  timeoutMs?: number;
  /** Set false for user-supplied hosts so a redirect cannot reach a private one. */
  followRedirects?: boolean;
  /**
   * For hosts a user typed (webhook URL, self-hosted GitLab): the URL must be
   * public https, and the connection is made to the address that was checked,
   * so DNS rebinding cannot switch it to a private one. Never follows redirects.
   */
  publicHostOnly?: boolean;
}

export interface ConnectorHttp {
  request<T = unknown>(
    url: string,
    options?: ConnectorRequestOptions,
  ): Promise<T>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_ERROR_DETAIL_CHARS = 300;
export const CONNECTOR_USER_AGENT = 'Chatty-Connectors/1.0';

export function buildUrl(
  url: string,
  query?: Record<string, QueryValue>,
): string {
  const target = new URL(url);
  for (const [key, value] of Object.entries(query ?? {})) {
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      if (item === undefined || item === null || item === '') continue;
      target.searchParams.append(key, String(item));
    }
  }
  return target.toString();
}

function encodeForm(form: Record<string, QueryScalar>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

async function readLimited(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = MAX_RESPONSE_BYTES - size;
    if (value.byteLength >= room) {
      chunks.push(value.subarray(0, room));
      size += room;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** DNS lookup for the pinned transport: fails when any address is private. */
function publicOnlyLookup(
  hostname: string,
  options: { all?: boolean },
  callback: LookupCallback,
): void {
  lookupCallback(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (
      addresses.length === 0 ||
      addresses.some((a) => isPrivateAddress(a.address))
    ) {
      return callback(
        new ConnectorRequestError('Private hosts are not allowed.'),
        [],
      );
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * fetch-shaped https client that resolves the host once, checks every
 * address, and connects to it. Redirects are returned, not followed.
 */
export const publicOnlyFetch = (async (
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> => {
  const url = await assertPublicHttpsUrl(
    input instanceof Request ? input.url : input.toString(),
  );
  const headers = (init.headers ?? {}) as Record<string, string>;
  const body = typeof init.body === 'string' ? init.body : undefined;
  return new Promise<Response>((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: init.method ?? 'GET',
        headers,
        lookup: publicOnlyLookup as never,
        signal: init.signal ?? undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          if (size >= MAX_RESPONSE_BYTES) return;
          chunks.push(chunk);
          size += chunk.length;
          if (size >= MAX_RESPONSE_BYTES) res.destroy();
        });
        const finish = () => {
          const status = res.statusCode ?? 502;
          const noBody = status === 204 || status === 304;
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value === 'string') responseHeaders.set(key, value);
          }
          resolve(
            new Response(
              noBody
                ? null
                : Buffer.concat(chunks).subarray(0, MAX_RESPONSE_BYTES),
              { status, headers: responseHeaders },
            ),
          );
        };
        res.on('end', finish);
        res.on('close', finish);
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}) as typeof fetch;

function errorDetail(body: string): string {
  const trimmed = body.replace(/\s+/g, ' ').trim();
  return trimmed.length > MAX_ERROR_DETAIL_CHARS
    ? `${trimmed.slice(0, MAX_ERROR_DETAIL_CHARS)}...`
    : trimmed;
}

export function createConnectorHttp(
  fetchImpl: typeof fetch = fetch,
  publicHostFetch: typeof fetch = fetchImpl === fetch
    ? publicOnlyFetch
    : fetchImpl,
): ConnectorHttp {
  return {
    async request<T>(
      url: string,
      options: ConnectorRequestOptions = {},
    ): Promise<T> {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': CONNECTOR_USER_AGENT,
        ...options.headers,
      };
      let body: string | undefined;
      if (options.json !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(options.json);
      } else if (options.form) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        body = encodeForm(options.form);
      }
      if (options.basicAuth) {
        const [user, pass] = options.basicAuth;
        headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
      }

      const target = buildUrl(url, options.query);
      const method = options.method ?? 'GET';
      let res: Response;
      try {
        const send = options.publicHostOnly ? publicHostFetch : fetchImpl;
        res = await send(target, {
          method,
          headers,
          body,
          redirect:
            options.followRedirects === false || options.publicHostOnly
              ? 'error'
              : 'follow',
          signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new ConnectorRequestError(
          `Request to ${new URL(url).host} failed: ${reason}`,
        );
      }

      const text = await readLimited(res);
      if (!res.ok) {
        throw new ConnectorRequestError(
          `${new URL(url).host} responded ${res.status}: ${errorDetail(text)}`,
          res.status,
        );
      }
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        return text as T;
      }
    },
  };
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Expands an IPv6 address (with an optional dotted IPv4 tail) to 8 hextets. */
function ipv6Hextets(ip: string): number[] | null {
  let text = ip.toLowerCase().split('%')[0];
  const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4Tail) {
    const o = v4Tail[1].split('.').map(Number);
    if (o.some((n) => !(n >= 0 && n <= 255))) return null;
    text =
      text.slice(0, -v4Tail[1].length) +
      `${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const parts = [...head, ...Array<string>(missing).fill('0'), ...tail];
  const hextets = parts.map((p) =>
    /^[0-9a-f]{1,4}$/.test(p) ? parseInt(p, 16) : NaN,
  );
  return hextets.some(Number.isNaN) ? null : hextets;
}

function embeddedIPv4(h: number[], offset: number): string {
  return [
    h[offset] >> 8,
    h[offset] & 0xff,
    h[offset + 1] >> 8,
    h[offset + 1] & 0xff,
  ].join('.');
}

function isPrivateIPv6(ip: string): boolean {
  const h = ipv6Hextets(ip);
  if (!h) return true;
  const zeroUpTo = (n: number) => h.slice(0, n).every((x) => x === 0);
  // ::, ::1, IPv4-compatible ::a.b.c.d and IPv4-mapped ::ffff:a.b.c.d
  if (zeroUpTo(6)) return isPrivateIPv4(embeddedIPv4(h, 6));
  if (zeroUpTo(5) && h[5] === 0xffff) return isPrivateIPv4(embeddedIPv4(h, 6));
  // NAT64 64:ff9b::/96 and local-use 64:ff9b:1::/48
  if (h[0] === 0x64 && h[1] === 0xff9b) {
    if (h[2] === 1) return true;
    return isPrivateIPv4(embeddedIPv4(h, 6));
  }
  // 6to4 2002:AABB:CCDD::/48 carries an IPv4 address
  if (h[0] === 0x2002) return isPrivateIPv4(embeddedIPv4(h, 1));
  return (
    (h[0] & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (h[0] & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (h[0] & 0xffc0) === 0xfec0 || // fec0::/10 site-local
    (h[0] & 0xff00) === 0xff00 || // ff00::/8 multicast
    (h[0] === 0x100 && h[1] === 0 && h[2] === 0 && h[3] === 0) || // 100::/64 discard
    (h[0] === 0x2001 && h[1] === 0x0db8) // documentation
  );
}

export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

/**
 * Rejects URLs that a user typed when they could reach the server's own
 * network (Ollama, Qdrant, MySQL): only https to public addresses is allowed.
 */
export async function assertPublicHttpsUrl(
  raw: string,
  resolve: (host: string) => Promise<{ address: string }[]> = (host) =>
    lookup(host, { all: true }),
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConnectorRequestError(`Invalid URL: ${raw}`);
  }
  if (url.protocol !== 'https:') {
    throw new ConnectorRequestError('Only https URLs are allowed.');
  }
  if (url.username || url.password) {
    throw new ConnectorRequestError('URLs with credentials are not allowed.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new ConnectorRequestError('Private hosts are not allowed.');
  }
  const addresses = isIP(host)
    ? [{ address: host }]
    : await resolve(host).catch(() => {
        throw new ConnectorRequestError(`Could not resolve ${host}.`);
      });
  if (
    addresses.length === 0 ||
    addresses.some((a) => isPrivateAddress(a.address))
  ) {
    throw new ConnectorRequestError('Private hosts are not allowed.');
  }
  return url;
}

/** Accepts "acme" or "acme.atlassian.net" and returns the bare host. */
export function normalizeHostUnder(
  value: string,
  suffix: string,
  label: string,
): string {
  const cleaned = value
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  const host = cleaned.endsWith(suffix) ? cleaned : `${cleaned}${suffix}`;
  const sub = host.slice(0, -suffix.length);
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(sub)) {
    throw new ConnectorRequestError(`Invalid ${label}: ${value}`);
  }
  return host;
}
