import type { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import type { ConnectorHttp } from '../http/connector-http';
import type { ConnectorsRepository } from '../repositories/connectors.repository';
import { ConnectorCryptoService } from '../services/connector-crypto.service';
import {
  oauthBindingCookie,
  ConnectorOAuthService,
  OAUTH_META,
} from '../services/connector-oauth.service';
import { findConnector } from '../services/connector-registry';

const crypto = new ConnectorCryptoService({
  get: () => 'a-very-long-secret-key',
} as unknown as ConfigService);

const scope = { kind: 'user' as const, userId: 7n };

const BASE_ENV: Record<string, string> = {
  PUBLIC_ORIGIN: 'https://chatty.example.com',
  GITHUB_CLIENT_ID: 'gh-id',
  GITHUB_CLIENT_SECRET: 'gh-secret',
  GITLAB_CLIENT_ID: 'gl-id',
  GITLAB_CLIENT_SECRET: 'gl-secret',
  SLACK_CLIENT_ID: 'sl-id',
  SLACK_CLIENT_SECRET: 'sl-secret',
  TRELLO_CLIENT_ID: 'trello-key',
  SHOPIFY_CLIENT_ID: 'sh-id',
  SHOPIFY_CLIENT_SECRET: 'sh-secret',
  ATLASSIAN_CLIENT_ID: 'at-id',
  ATLASSIAN_CLIENT_SECRET: 'at-secret',
  BRAVE_SEARCH_API_KEY: 'server-brave',
};

function setup(env: Record<string, string> = BASE_ENV) {
  const repository = {
    upsertConnection: jest.fn().mockResolvedValue({ updatedAt: new Date() }),
    findConnection: jest.fn().mockResolvedValue({ id: 1n }),
  };
  const request = jest.fn();
  const service = new ConnectorOAuthService(
    { get: (k: string) => env[k] } as unknown as ConfigService,
    crypto,
    repository as unknown as ConnectorsRepository,
  );
  service.useHttp({ request } as unknown as ConnectorHttp);
  return { service, repository, request };
}

function savedCredentials(repository: { upsertConnection: jest.Mock }) {
  const calls = repository.upsertConnection.mock.calls as [
    unknown,
    string,
    string,
  ][];
  return crypto.decrypt(calls[0][2]);
}

function stateOf(url: string): string {
  return new URL(url).searchParams.get('state')!;
}

/** Starts a sign-in the way the browser does: state plus binding cookie. */
function begin(
  service: ConnectorOAuthService,
  connectorId: string,
  fields: Record<string, string> = {},
) {
  const { url, binding } = service.start(scope, connectorId, fields);
  return {
    url,
    state: stateOf(url),
    cookies: { [oauthBindingCookie(connectorId)]: binding },
  };
}

describe('ConnectorOAuthService', () => {
  it('chooses how each connector is connected', () => {
    const { service } = setup();
    expect(service.authType(findConnector('github')!)).toBe('oauth');
    expect(service.authType(findConnector('notion')!)).toBe('key');
    expect(service.authType(findConnector('brave_search')!)).toBe('none');
    expect(service.authType(findConnector('weather')!)).toBe('none');
    expect(service.authType(findConnector('trello')!)).toBe('oauth');
  });

  it('builds the provider sign-in URL', () => {
    const { service } = setup();
    const url = new URL(service.start(scope, 'github').url);
    expect(url.origin + url.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(url.searchParams.get('client_id')).toBe('gh-id');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://chatty.example.com/api/connectors/oauth/callback',
    );
    expect(url.searchParams.get('scope')).toBe('repo read:user');
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(url.toString()).not.toContain('gh-secret');
  });

  it('adds PKCE and provider-specific scope parameters', () => {
    const { service } = setup();
    const gitlab = new URL(service.start(scope, 'gitlab').url);
    expect(gitlab.searchParams.get('code_challenge_method')).toBe('S256');
    expect(gitlab.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);

    const slack = new URL(service.start(scope, 'slack').url);
    expect(slack.searchParams.get('user_scope')).toContain('search:read');
    expect(slack.searchParams.get('scope')).toBeNull();
  });

  it('uses a return URL for token-in-fragment providers', () => {
    const { service } = setup();
    const url = new URL(service.start(scope, 'trello').url);
    expect(url.searchParams.get('key')).toBe('trello-key');
    const returnUrl = new URL(url.searchParams.get('return_url')!);
    expect(returnUrl.pathname).toBe('/api/connectors/oauth/fragment');
    expect(returnUrl.searchParams.get('state')).toBeTruthy();
  });

  it('refuses connectors without a configured app', () => {
    const { service } = setup();
    expect(() => service.start(scope, 'notion')).toThrow('not available');
  });

  it('asks for pre-sign-in fields', () => {
    const { service } = setup();
    expect(() => service.start(scope, 'shopify')).toThrow('Store is required');
    const url = new URL(service.start(scope, 'shopify', { shop: 'acme' }).url);
    expect(url.host).toBe('acme.myshopify.com');
  });

  it('exchanges the code and stores the token with the account name', async () => {
    const { service, repository, request } = setup();
    const { state, cookies } = begin(service, 'github');
    request.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('access_token')
          ? { access_token: 'gho_abc', scope: 'repo' }
          : { login: 'octocat' },
      ),
    );

    const result = await service.handleCallback({ code: 'c1', state }, cookies);

    expect(result).toEqual({
      ok: true,
      connectorId: 'github',
      account: 'octocat',
    });
    const [tokenUrl, tokenOptions] = request.mock.calls[0] as [
      string,
      { form: Record<string, string> },
    ];
    expect(tokenUrl).toBe('https://github.com/login/oauth/access_token');
    expect(tokenOptions.form).toMatchObject({
      code: 'c1',
      client_id: 'gh-id',
      client_secret: 'gh-secret',
      grant_type: 'authorization_code',
    });
    const [savedScope, connectorId] = repository.upsertConnection.mock
      .calls[0] as [unknown, string];
    expect(savedScope).toEqual(scope);
    expect(connectorId).toBe('github');
    expect(savedCredentials(repository)).toEqual({
      token: 'gho_abc',
      [OAUTH_META.auth]: 'oauth',
      [OAUTH_META.account]: 'octocat',
    });
  });

  it('sends the PKCE verifier and keeps refresh data', async () => {
    const { service, repository, request } = setup();
    const { state, cookies } = begin(service, 'gitlab');
    request.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/oauth/token')
          ? { access_token: 'gl-a', refresh_token: 'gl-r', expires_in: 7200 }
          : { username: 'tanuki' },
      ),
    );

    await service.handleCallback({ code: 'c2', state }, cookies);

    const form = (
      request.mock.calls[0] as [string, { form: Record<string, string> }]
    )[1].form;
    expect(form.code_verifier).toMatch(/^[\w-]{43}$/);
    const saved = savedCredentials(repository);
    expect(saved[OAUTH_META.refreshToken]).toBe('gl-r');
    expect(Number(saved[OAUTH_META.expiresAt])).toBeGreaterThan(Date.now());
  });

  it('finds the Atlassian site behind the token', async () => {
    const { service, repository, request } = setup();
    const { state, cookies } = begin(service, 'jira');
    request.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('accessible-resources')
          ? [
              {
                id: '11111111-2222-3333-4444-555555555555',
                url: 'https://acme.atlassian.net',
                name: 'acme',
                scopes: ['read:jira-work'],
              },
            ]
          : { access_token: 'at-a', refresh_token: 'at-r', expires_in: 3600 },
      ),
    );

    const result = await service.handleCallback({ code: 'c', state }, cookies);

    expect(result).toMatchObject({ ok: true, account: 'acme.atlassian.net' });
    expect(savedCredentials(repository)).toMatchObject({
      token: 'at-a',
      cloud_id: '11111111-2222-3333-4444-555555555555',
      site: 'acme.atlassian.net',
    });
  });

  it('reports a denied sign-in without saving', async () => {
    const { service, repository } = setup();
    const { state, cookies } = begin(service, 'github');

    const result = await service.handleCallback(
      {
        error: 'access_denied',
        state,
      },
      cookies,
    );

    expect(result).toEqual({
      ok: false,
      connectorId: 'github',
      error: 'Access was not granted.',
    });
    expect(repository.upsertConnection).not.toHaveBeenCalled();
  });

  it('rejects a forged or tampered state', async () => {
    const { service, repository } = setup();
    const { state, cookies } = begin(service, 'github');
    const tampered = `${state.slice(0, -4)}AAAA`;

    await expect(
      service.handleCallback({ code: 'x', state: tampered }, cookies),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      service.handleCallback({ code: 'x', state: 'nope' }, cookies),
    ).resolves.toMatchObject({ ok: false });
    // Encrypted credentials are not accepted as a state either.
    const creds = Buffer.from(crypto.encrypt({ token: 'x' })).toString(
      'base64url',
    );
    await expect(
      service.handleCallback({ code: 'x', state: creds }, cookies),
    ).resolves.toMatchObject({ ok: false });
    expect(repository.upsertConnection).not.toHaveBeenCalled();
  });

  it('only finishes a sign-in in the browser that started it, once', async () => {
    const { service, repository, request } = setup();
    const { state, cookies } = begin(service, 'github');
    request
      .mockResolvedValueOnce({ access_token: 'gho_1' })
      .mockResolvedValueOnce({ login: 'octocat' });

    // A victim opening the attacker's link has no (or another) binding cookie.
    for (const jar of [{}, { [oauthBindingCookie('github')]: 'other' }]) {
      await expect(
        service.handleCallback({ code: 'x', state }, jar),
      ).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining('another browser') as unknown as string,
      });
    }
    expect(request).not.toHaveBeenCalled();

    await expect(
      service.handleCallback({ code: 'x', state }, cookies),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      service.handleCallback({ code: 'x', state }, cookies),
    ).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('already used') as unknown as string,
    });
    expect(repository.upsertConnection).toHaveBeenCalledTimes(1);
  });

  it('rejects an expired state', async () => {
    const { service } = setup();
    const now = Date.now();
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now);
    const { state, cookies } = begin(service, 'github');
    spy.mockReturnValue(now + 11 * 60 * 1000);

    await expect(
      service.handleCallback({ code: 'x', state }, cookies),
    ).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('too long') as unknown as string,
    });
    spy.mockRestore();
  });

  it('checks the Shopify signature', async () => {
    const { service, repository, request } = setup();
    const { state, cookies } = begin(service, 'shopify', { shop: 'acme' });
    request.mockResolvedValue({ access_token: 'shpat_1' });
    const query = {
      code: 'c',
      shop: 'acme.myshopify.com',
      state,
      timestamp: '1',
    };
    const message = Object.keys(query)
      .sort()
      .map((k) => `${k}=${query[k as keyof typeof query]}`)
      .join('&');
    const hmac = createHmac('sha256', 'sh-secret')
      .update(message)
      .digest('hex');

    await expect(
      service.handleCallback({ ...query, hmac: '0'.repeat(64) }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      service.handleCallback({ ...query, hmac }, cookies),
    ).resolves.toMatchObject({ ok: true, account: 'acme.myshopify.com' });
    expect(savedCredentials(repository)).toMatchObject({
      shop: 'acme.myshopify.com',
      access_token: 'shpat_1',
    });
  });

  it('stores a token from the URL fragment flow', async () => {
    const { service, repository, request } = setup();
    const started = begin(service, 'trello');
    const { cookies } = started;
    const url = new URL(started.url);
    const state = new URL(url.searchParams.get('return_url')!).searchParams.get(
      'state',
    )!;
    request.mockResolvedValue({ username: 'taco' });

    await expect(
      service.handleFragment(state, 'short', cookies),
    ).resolves.toMatchObject({ ok: false });
    const result = await service.handleFragment(state, 'a'.repeat(64), cookies);

    expect(result).toEqual({
      ok: true,
      connectorId: 'trello',
      account: 'taco',
    });
    expect(savedCredentials(repository)).toMatchObject({
      api_key: 'trello-key',
      token: 'a'.repeat(64),
    });
  });

  it('refreshes an expiring token and saves it', async () => {
    const { service, repository, request } = setup();
    request.mockResolvedValue({
      access_token: 'new-a',
      refresh_token: 'new-r',
      expires_in: 3600,
    });
    const stored = {
      token: 'old-a',
      [OAUTH_META.auth]: 'oauth',
      [OAUTH_META.refreshToken]: 'old-r',
      [OAUTH_META.expiresAt]: String(Date.now() + 30_000),
    };

    const creds = await service.prepareCredentials(
      findConnector('gitlab')!,
      scope,
      stored,
    );

    expect(creds.token).toBe('new-a');
    const form = (
      request.mock.calls[0] as [string, { form: Record<string, string> }]
    )[1].form;
    expect(form).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'old-r',
    });
    expect(savedCredentials(repository)[OAUTH_META.refreshToken]).toBe('new-r');
  });

  it('shares one refresh between concurrent replies', async () => {
    const { service, request } = setup();
    request.mockResolvedValue({ access_token: 'new-a', expires_in: 3600 });
    const stored = {
      token: 'old-a',
      [OAUTH_META.auth]: 'oauth',
      [OAUTH_META.refreshToken]: 'old-r',
      [OAUTH_META.expiresAt]: String(Date.now() + 30_000),
    };
    const def = findConnector('gitlab')!;

    const [a, b] = await Promise.all([
      service.prepareCredentials(def, scope, stored),
      service.prepareCredentials(def, scope, stored),
    ]);

    expect(request).toHaveBeenCalledTimes(1);
    expect([a.token, b.token]).toEqual(['new-a', 'new-a']);
  });

  it('does not bring back a connection removed during a refresh', async () => {
    const { service, repository, request } = setup();
    repository.findConnection.mockResolvedValue(null);
    request.mockResolvedValue({ access_token: 'new-a', expires_in: 3600 });

    await service.prepareCredentials(findConnector('gitlab')!, scope, {
      token: 'old-a',
      [OAUTH_META.auth]: 'oauth',
      [OAUTH_META.refreshToken]: 'old-r',
      [OAUTH_META.expiresAt]: String(Date.now() + 30_000),
    });

    expect(repository.upsertConnection).not.toHaveBeenCalled();
  });

  it('leaves a fresh token alone and merges server keys', async () => {
    const { service, request } = setup();
    const github = await service.prepareCredentials(
      findConnector('github')!,
      scope,
      {
        token: 'a',
        [OAUTH_META.auth]: 'oauth',
        [OAUTH_META.refreshToken]: 'r',
        [OAUTH_META.expiresAt]: String(Date.now() + 3_600_000),
      },
    );
    expect(github.token).toBe('a');
    const brave = await service.prepareCredentials(
      findConnector('brave_search')!,
      scope,
      undefined,
    );
    expect(brave.api_key).toBe('server-brave');
    expect(request).not.toHaveBeenCalled();
  });
});
