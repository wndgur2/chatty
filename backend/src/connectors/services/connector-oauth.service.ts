import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { OwnerScope } from '../../auth/utils/owner-scope.util';
import {
  createConnectorHttp,
  type ConnectorHttp,
} from '../http/connector-http';
import { ConnectorsRepository } from '../repositories/connectors.repository';
import type {
  ConnectorDefinition,
  ConnectorOAuthConfig,
  OAuthTokenResponse,
} from '../types/connector.types';
import { ConnectorCryptoService } from './connector-crypto.service';
import { findConnector } from './connector-registry';

const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_PURPOSE = 'connector-oauth-state';
/** Refresh a token this long before it expires. */
const REFRESH_MARGIN_MS = 2 * 60 * 1000;

/** Credential keys the app adds next to what the tools read. */
export const OAUTH_META = {
  auth: '__auth',
  account: '__account',
  refreshToken: '__refresh_token',
  expiresAt: '__expires_at',
} as const;

export type ConnectorAuthType = 'none' | 'oauth' | 'key';

type OAuthState = {
  purpose: typeof STATE_PURPOSE;
  /** One-time id, so a state can finish only one sign-in. */
  id: string;
  /** sha256 of the browser binding stored in an HttpOnly cookie by start(). */
  binding: string;
  owner: { kind: 'user'; id: string } | { kind: 'guest'; id: string };
  connectorId: string;
  verifier?: string;
  pre: Record<string, string>;
  expiresAt: number;
};

/** Cookie that ties a sign-in to the browser that started it. */
export function oauthBindingCookie(connectorId: string): string {
  return `chatty_oauth_${connectorId}`;
}

export type OAuthResult =
  | { ok: true; connectorId: string; account: string }
  | { ok: false; connectorId?: string; error: string };

function base64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

@Injectable()
export class ConnectorOAuthService {
  private readonly logger = new Logger(ConnectorOAuthService.name);
  /** State ids already used, until they expire (single process). */
  private readonly usedStates = new Map<string, number>();
  /** Refreshes in flight, so two replies never spend one refresh token. */
  private readonly refreshing = new Map<
    string,
    Promise<Record<string, string>>
  >();
  private http: ConnectorHttp = createConnectorHttp();

  constructor(
    private readonly config: ConfigService,
    private readonly crypto: ConnectorCryptoService,
    private readonly repository: ConnectorsRepository,
  ) {}

  /** For tests. */
  useHttp(http: ConnectorHttp) {
    this.http = http;
  }

  /* ------------------------------------------------------------ settings */

  private env(name: string): string {
    return this.config.get<string>(name)?.trim() ?? '';
  }

  private client(oauth: ConnectorOAuthConfig) {
    return {
      id: this.env(`${oauth.clientEnv}_CLIENT_ID`),
      secret: this.env(`${oauth.clientEnv}_CLIENT_SECRET`),
    };
  }

  oauthAvailable(def: ConnectorDefinition): boolean {
    if (!def.oauth || !this.crypto.isConfigured()) return false;
    const { id, secret } = this.client(def.oauth);
    return Boolean(id && (secret || def.oauth.flow === 'fragment'));
  }

  /** Values of `serverKeys` that the operator has set. */
  serverValues(def: ConnectorDefinition): Record<string, string> {
    const values: Record<string, string> = {};
    for (const [field, envName] of Object.entries(def.serverKeys ?? {})) {
      const value = this.env(envName);
      if (value) values[field] = value;
    }
    return values;
  }

  /** Required fields the user still has to provide. */
  missingFields(def: ConnectorDefinition): string[] {
    const server = this.serverValues(def);
    return def.authFields
      .filter((f) => !f.optional && !server[f.key])
      .map((f) => f.key);
  }

  authType(def: ConnectorDefinition): ConnectorAuthType {
    if (this.missingFields(def).length === 0) return 'none';
    return this.oauthAvailable(def) ? 'oauth' : 'key';
  }

  private origin(): string {
    const origin = this.env('PUBLIC_ORIGIN').replace(/\/+$/, '');
    if (!origin) {
      throw new ServiceUnavailableException(
        'PUBLIC_ORIGIN is not set, so sign-in redirects cannot be built.',
      );
    }
    return origin;
  }

  callbackUrl(flow: 'code' | 'fragment' = 'code'): string {
    return `${this.origin()}/api/connectors/oauth/${flow === 'fragment' ? 'fragment' : 'callback'}`;
  }

  /** Origin the callback page may post its result to. */
  openerOrigin(): string {
    return this.env('PUBLIC_ORIGIN').replace(/\/+$/, '');
  }

  /* --------------------------------------------------------------- start */

  start(
    scope: OwnerScope,
    connectorId: string,
    input: Record<string, unknown> = {},
  ): { url: string; binding: string } {
    const def = findConnector(connectorId);
    if (!def?.oauth || !this.oauthAvailable(def)) {
      throw new BadRequestException(
        `Sign-in is not available for ${def?.name ?? connectorId}.`,
      );
    }
    const oauth = def.oauth;
    const pre: Record<string, string> = {};
    for (const field of oauth.preFields ?? []) {
      const raw = input[field.key];
      const value = typeof raw === 'string' ? raw.trim() : '';
      if (!value && !field.optional) {
        throw new BadRequestException(`${field.label} is required.`);
      }
      if (value.length > 255) {
        throw new BadRequestException(`${field.label} is too long.`);
      }
      if (value) pre[field.key] = value;
    }

    const client = this.client(oauth);
    const verifier = oauth.pkce ? base64url(randomBytes(32)) : undefined;
    const binding = base64url(randomBytes(32));
    const state = this.sealState({
      purpose: STATE_PURPOSE,
      id: base64url(randomBytes(16)),
      binding: sha256(binding),
      owner:
        scope.kind === 'user'
          ? { kind: 'user', id: scope.userId.toString() }
          : { kind: 'guest', id: scope.guestSessionId },
      connectorId: def.id,
      verifier,
      pre,
      expiresAt: Date.now() + STATE_TTL_MS,
    });

    let base: string;
    try {
      base =
        typeof oauth.authorizeUrl === 'function'
          ? oauth.authorizeUrl(pre)
          : oauth.authorizeUrl;
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : String(err),
      );
    }
    const url = new URL(base);
    const params = url.searchParams;
    params.set(oauth.clientIdParam ?? 'client_id', client.id);
    if (oauth.flow === 'fragment') {
      const returnUrl = new URL(this.callbackUrl('fragment'));
      returnUrl.searchParams.set('state', state);
      params.set('return_url', returnUrl.toString());
    } else {
      params.set('redirect_uri', this.callbackUrl());
      params.set('response_type', 'code');
      params.set('state', state);
    }
    if (oauth.scopes?.length) {
      params.set(
        oauth.scopeParam ?? 'scope',
        oauth.scopes.join(oauth.scopeSeparator ?? ' '),
      );
    }
    for (const [key, value] of Object.entries(oauth.authorizeParams ?? {})) {
      params.set(key, value);
    }
    if (verifier) {
      params.set(
        'code_challenge',
        base64url(createHash('sha256').update(verifier).digest()),
      );
      params.set('code_challenge_method', 'S256');
    }
    return { url: url.toString(), binding };
  }

  /** Binding cookies are Secure when Chatty is served over https. */
  secureCookies(): boolean {
    return (this.config.get<string>('PUBLIC_ORIGIN') ?? '').startsWith(
      'https://',
    );
  }

  /* ------------------------------------------------------------ callback */

  async handleCallback(
    query: Record<string, string>,
    cookies: Record<string, string> = {},
  ): Promise<OAuthResult> {
    let state: OAuthState;
    try {
      state = this.openState(query.state ?? '', cookies);
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    const def = findConnector(state.connectorId);
    if (!def?.oauth || !this.oauthAvailable(def)) {
      return {
        ok: false,
        connectorId: state.connectorId,
        error: 'Sign-in is not available for this service.',
      };
    }
    if (query.error) {
      const denied = query.error === 'access_denied';
      return {
        ok: false,
        connectorId: def.id,
        error: denied
          ? 'Access was not granted.'
          : (query.error_description ?? query.error).slice(0, 200),
      };
    }
    if (!query.code) {
      return { ok: false, connectorId: def.id, error: 'No code was returned.' };
    }
    try {
      if (def.id === 'shopify') this.verifyShopifyHmac(def.oauth, query);
      this.consume(state);
      const token = await this.exchange(def.oauth, state, {
        grant_type: 'authorization_code',
        code: query.code,
        redirect_uri: this.callbackUrl(),
        ...(state.verifier ? { code_verifier: state.verifier } : {}),
      });
      return await this.save(def, state, token, query);
    } catch (err) {
      this.logger.warn(
        `OAuth callback for ${def.id} failed: ${(err as Error).message}`,
      );
      return {
        ok: false,
        connectorId: def.id,
        error: `Could not finish connecting ${def.name}. Please try again.`,
      };
    }
  }

  /** Token flows that return the token in the URL fragment (Trello). */
  async handleFragment(
    stateValue: string,
    token: string,
    cookies: Record<string, string> = {},
  ): Promise<OAuthResult> {
    let state: OAuthState;
    try {
      state = this.openState(stateValue, cookies);
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    const def = findConnector(state.connectorId);
    if (
      !def?.oauth ||
      def.oauth.flow !== 'fragment' ||
      !this.oauthAvailable(def)
    ) {
      return { ok: false, error: 'Sign-in is not available for this service.' };
    }
    if (!/^[A-Za-z0-9_-]{16,512}$/.test(token)) {
      return {
        ok: false,
        connectorId: def.id,
        error: 'Access was not granted.',
      };
    }
    try {
      this.consume(state);
      return await this.save(def, state, { access_token: token }, {});
    } catch (err) {
      this.logger.warn(
        `OAuth fragment for ${def.id} failed: ${(err as Error).message}`,
      );
      return {
        ok: false,
        connectorId: def.id,
        error: `Could not finish connecting ${def.name}. Please try again.`,
      };
    }
  }

  private async save(
    def: ConnectorDefinition,
    state: OAuthState,
    token: OAuthTokenResponse,
    query: Record<string, string>,
  ): Promise<OAuthResult> {
    const oauth = def.oauth!;
    const pre = { ...state.pre, __client_id: this.client(oauth).id };
    const { credentials, account } = await oauth.finish({
      token,
      pre,
      query,
      http: this.http,
    });
    const stored: Record<string, string> = {
      ...credentials,
      [OAUTH_META.auth]: 'oauth',
    };
    if (account) stored[OAUTH_META.account] = account.slice(0, 200);
    this.applyExpiry(stored, token);
    const scope: OwnerScope =
      state.owner.kind === 'user'
        ? { kind: 'user', userId: BigInt(state.owner.id) }
        : { kind: 'guest', guestSessionId: state.owner.id };
    await this.repository.upsertConnection(
      scope,
      def.id,
      this.crypto.encrypt(stored),
    );
    return { ok: true, connectorId: def.id, account: account ?? '' };
  }

  private applyExpiry(
    stored: Record<string, string>,
    token: OAuthTokenResponse,
  ) {
    if (typeof token.refresh_token === 'string' && token.refresh_token) {
      stored[OAUTH_META.refreshToken] = token.refresh_token;
    }
    const seconds = Number(token.expires_in);
    if (Number.isFinite(seconds) && seconds > 0) {
      stored[OAUTH_META.expiresAt] = String(Date.now() + seconds * 1000);
    } else {
      delete stored[OAUTH_META.expiresAt];
    }
  }

  /* ------------------------------------------------------- token request */

  private async exchange(
    oauth: ConnectorOAuthConfig,
    state: Pick<OAuthState, 'pre'>,
    grant: Record<string, string>,
  ): Promise<OAuthTokenResponse> {
    if (!oauth.tokenUrl)
      throw new Error('This provider has no token endpoint.');
    const url =
      typeof oauth.tokenUrl === 'function'
        ? oauth.tokenUrl(state.pre)
        : oauth.tokenUrl;
    const client = this.client(oauth);
    const style = oauth.tokenRequest ?? 'form';
    const withClient = {
      ...grant,
      client_id: client.id,
      client_secret: client.secret,
    };
    const basicAuth: [string, string] = [client.id, client.secret];
    switch (style) {
      case 'form-basic':
        return this.http.request(url, {
          method: 'POST',
          form: { ...grant, client_id: client.id },
          basicAuth,
          followRedirects: false,
        });
      case 'json':
        return this.http.request(url, {
          method: 'POST',
          json: withClient,
          followRedirects: false,
        });
      case 'json-basic':
        return this.http.request(url, {
          method: 'POST',
          json: grant,
          basicAuth,
          followRedirects: false,
        });
      case 'query':
        return this.http.request(url, {
          method: 'POST',
          query: withClient,
          followRedirects: false,
        });
      default:
        return this.http.request(url, {
          method: 'POST',
          form: withClient,
          followRedirects: false,
        });
    }
  }

  /**
   * Returns credentials ready for the tools: operator keys merged in and an
   * expiring OAuth token refreshed (and saved) when needed.
   */
  async prepareCredentials(
    def: ConnectorDefinition,
    scope: OwnerScope,
    stored: Record<string, string> | undefined,
  ): Promise<Record<string, string>> {
    const merged = { ...this.serverValues(def), ...(stored ?? {}) };
    if (!stored || stored[OAUTH_META.auth] !== 'oauth' || !def.oauth) {
      return merged;
    }
    const expiresAt = Number(stored[OAUTH_META.expiresAt]);
    const refreshToken = stored[OAUTH_META.refreshToken];
    if (
      !Number.isFinite(expiresAt) ||
      !refreshToken ||
      expiresAt - REFRESH_MARGIN_MS > Date.now()
    ) {
      return merged;
    }
    // Providers that rotate refresh tokens accept each one only once, so two
    // replies starting together must share a single refresh.
    const key = `${scope.kind === 'user' ? `u${scope.userId}` : `g${scope.guestSessionId}`}:${def.id}`;
    const running = this.refreshing.get(key);
    if (running) return running;
    const refresh = this.refresh(def, scope, stored, refreshToken).finally(() =>
      this.refreshing.delete(key),
    );
    this.refreshing.set(key, refresh);
    return refresh;
  }

  private async refresh(
    def: ConnectorDefinition,
    scope: OwnerScope,
    stored: Record<string, string>,
    refreshToken: string,
  ): Promise<Record<string, string>> {
    if (!def.oauth) return stored;
    const token = await this.exchange(
      def.oauth,
      { pre: { shop: stored.shop ?? '' } },
      { grant_type: 'refresh_token', refresh_token: refreshToken },
    );
    const access =
      typeof token.access_token === 'string' ? token.access_token : '';
    if (!access) throw new Error(`${def.name} did not return a new token.`);
    const next = { ...stored, [def.oauth.tokenField ?? 'token']: access };
    this.applyExpiry(next, token);
    if (!next[OAUTH_META.refreshToken])
      next[OAUTH_META.refreshToken] = refreshToken;
    // Do not bring back a connection the user removed meanwhile.
    if (await this.repository.findConnection(scope, def.id)) {
      await this.repository.upsertConnection(
        scope,
        def.id,
        this.crypto.encrypt(next),
      );
    }
    return { ...this.serverValues(def), ...next };
  }

  /* --------------------------------------------------------------- state */

  private sealState(state: OAuthState): string {
    const sealed = this.crypto.encrypt({ state: JSON.stringify(state) });
    return Buffer.from(sealed, 'utf8').toString('base64url');
  }

  /**
   * Opens a state for finishing a sign-in: it must be sealed by us, fresh,
   * unused, and come back to the same browser that started it (the binding
   * cookie). Without the cookie check, anyone could send a victim their own
   * sign-in link and receive the victim's account token.
   */
  private openState(
    value: string,
    cookies: Record<string, string>,
  ): OAuthState {
    const state = this.decodeState(value);
    const cookie = cookies[oauthBindingCookie(state.connectorId)] ?? '';
    const expected = Buffer.from(state.binding ?? '', 'utf8');
    const actual = Buffer.from(sha256(cookie), 'utf8');
    if (
      !cookie ||
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    ) {
      throw new Error(
        'This sign-in was started in another browser. Please start again from Chatty.',
      );
    }
    if (this.usedStates.has(state.id)) {
      throw new Error(
        'This sign-in link was already used. Please start again.',
      );
    }
    return state;
  }

  /** Marks a state used once it is about to grant access. */
  private consume(state: OAuthState) {
    this.pruneUsedStates();
    if (this.usedStates.has(state.id)) {
      throw new Error(
        'This sign-in link was already used. Please start again.',
      );
    }
    this.usedStates.set(state.id, state.expiresAt);
  }

  private pruneUsedStates() {
    const now = Date.now();
    for (const [id, expiresAt] of this.usedStates) {
      if (expiresAt < now) this.usedStates.delete(id);
    }
  }

  private decodeState(value: string): OAuthState {
    let state: OAuthState;
    try {
      const sealed = Buffer.from(value, 'base64url').toString('utf8');
      state = JSON.parse(this.crypto.decrypt(sealed).state) as OAuthState;
    } catch {
      throw new Error('This sign-in link is invalid. Please start again.');
    }
    if (state.purpose !== STATE_PURPOSE) {
      throw new Error('This sign-in link is invalid. Please start again.');
    }
    if (state.expiresAt < Date.now()) {
      throw new Error('This sign-in took too long. Please start again.');
    }
    return state;
  }

  private verifyShopifyHmac(
    oauth: ConnectorOAuthConfig,
    query: Record<string, string>,
  ) {
    const { hmac, ...rest } = query;
    if (!hmac) throw new Error('Missing Shopify signature.');
    const message = Object.keys(rest)
      .sort()
      .map((k) => `${k}=${rest[k]}`)
      .join('&');
    const expected = createHmac('sha256', this.client(oauth).secret)
      .update(message)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(hmac, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error('Shopify signature does not match.');
    }
  }
}
