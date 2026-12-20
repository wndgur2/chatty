import { lookup } from 'node:dns/promises';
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
  const text = await res.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    return text.slice(0, MAX_RESPONSE_BYTES);
  }
  return text;
}

function errorDetail(body: string): string {
  const trimmed = body.replace(/\s+/g, ' ').trim();
  return trimmed.length > MAX_ERROR_DETAIL_CHARS
    ? `${trimmed.slice(0, MAX_ERROR_DETAIL_CHARS)}...`
    : trimmed;
}

export function createConnectorHttp(
  fetchImpl: typeof fetch = fetch,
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
        res = await fetchImpl(target, {
          method,
          headers,
          body,
          redirect: options.followRedirects === false ? 'error' : 'follow',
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

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('::ffff:')) {
    return isPrivateIPv4(lower.slice('::ffff:'.length));
  }
  return (
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80') ||
    lower.startsWith('ff')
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
