import { normalizeHostUnder } from '../http/connector-http';
import type {
  ConnectorOAuthConfig,
  OAuthFinishContext,
} from '../types/connector.types';

/**
 * Sign-in settings per connector. A connector shows a "Connect" button that
 * opens the provider's sign-in page when the server has `${clientEnv}_CLIENT_ID`
 * (and, for most providers, `_CLIENT_SECRET`). Without them it falls back to
 * the key form.
 */

const str = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';

function accessToken(ctx: OAuthFinishContext): string {
  const token = str(ctx.token.access_token);
  if (!token) throw new Error('The provider did not return an access token.');
  return token;
}

async function tryLabel(fn: () => Promise<string>): Promise<string> {
  try {
    return await fn();
  } catch {
    return '';
  }
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

const ATLASSIAN_SCOPES = {
  jira: [
    'read:jira-work',
    'write:jira-work',
    'read:jira-user',
    'offline_access',
  ],
  confluence: [
    'read:confluence-content.summary',
    'read:confluence-content.all',
    'search:confluence',
    'read:page:confluence',
    'write:page:confluence',
    'offline_access',
  ],
};

function atlassianOAuth(product: 'jira' | 'confluence'): ConnectorOAuthConfig {
  return {
    clientEnv: 'ATLASSIAN',
    authorizeUrl: 'https://auth.atlassian.com/authorize',
    tokenUrl: 'https://auth.atlassian.com/oauth/token',
    scopes: ATLASSIAN_SCOPES[product],
    authorizeParams: { audience: 'api.atlassian.com', prompt: 'consent' },
    tokenRequest: 'json',
    async finish(ctx) {
      const token = accessToken(ctx);
      const sites = await ctx.http.request<
        { id: string; url: string; name: string; scopes: string[] }[]
      >('https://api.atlassian.com/oauth/token/accessible-resources', {
        headers: bearer(token),
      });
      const site = sites.find((s) =>
        s.scopes.some((scope) => scope.includes(product)),
      );
      if (!site) {
        throw new Error(`No ${product} site was shared with Chatty.`);
      }
      return {
        credentials: {
          token,
          cloud_id: site.id,
          site: new URL(site.url).host,
        },
        account: new URL(site.url).host,
      };
    },
  };
}

export const OAUTH_CONFIGS: Record<string, ConnectorOAuthConfig> = {
  github: {
    clientEnv: 'GITHUB',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['repo', 'read:user'],
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ login: string }>(
          'https://api.github.com/user',
          {
            headers: {
              ...bearer(token),
              Accept: 'application/vnd.github+json',
            },
          },
        );
        return me.login;
      });
      return { credentials: { token }, account };
    },
  },

  gitlab: {
    clientEnv: 'GITLAB',
    authorizeUrl: 'https://gitlab.com/oauth/authorize',
    tokenUrl: 'https://gitlab.com/oauth/token',
    scopes: ['api', 'read_user'],
    pkce: true,
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ username: string }>(
          'https://gitlab.com/api/v4/user',
          { headers: bearer(token) },
        );
        return me.username;
      });
      return { credentials: { token }, account };
    },
  },

  notion: {
    clientEnv: 'NOTION',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    authorizeParams: { owner: 'user' },
    tokenRequest: 'json-basic',
    finish(ctx) {
      return Promise.resolve({
        credentials: { token: accessToken(ctx) },
        account: str(ctx.token.workspace_name),
      });
    },
  },

  slack: {
    clientEnv: 'SLACK',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    // A user token, so search and history work for what the user can see.
    scopeParam: 'user_scope',
    scopeSeparator: ',',
    scopes: [
      'channels:read',
      'channels:history',
      'groups:read',
      'groups:history',
      'search:read',
      'users:read',
      'chat:write',
    ],
    finish(ctx) {
      const user = ctx.token.authed_user as
        | { access_token?: string }
        | undefined;
      if (ctx.token.ok === false || !user?.access_token) {
        throw new Error(str(ctx.token.error) || 'Slack sign-in failed.');
      }
      const team = ctx.token.team as { name?: string } | undefined;
      return Promise.resolve({
        credentials: { token: user.access_token },
        account: team?.name ?? '',
      });
    },
  },

  linear: {
    clientEnv: 'LINEAR',
    authorizeUrl: 'https://linear.app/oauth/authorize',
    tokenUrl: 'https://api.linear.app/oauth/token',
    scopes: ['read', 'write'],
    scopeSeparator: ',',
    authorizeParams: { prompt: 'consent' },
    tokenField: 'api_key',
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const res = await ctx.http.request<{
          data: { viewer: { organization: { name: string } } };
        }>('https://api.linear.app/graphql', {
          method: 'POST',
          headers: bearer(token),
          json: { query: '{ viewer { organization { name } } }' },
        });
        return res.data.viewer.organization.name;
      });
      return { credentials: { api_key: token }, account };
    },
  },

  jira: atlassianOAuth('jira'),
  confluence: atlassianOAuth('confluence'),

  trello: {
    clientEnv: 'TRELLO',
    flow: 'fragment',
    authorizeUrl: 'https://trello.com/1/authorize',
    clientIdParam: 'key',
    scopes: ['read', 'write'],
    scopeSeparator: ',',
    authorizeParams: {
      expiration: 'never',
      name: 'Chatty',
      response_type: 'fragment',
      callback_method: 'fragment',
    },
    async finish(ctx) {
      const token = accessToken(ctx);
      const apiKey = ctx.pre.__client_id;
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ username: string }>(
          'https://api.trello.com/1/members/me',
          { query: { key: apiKey, token, fields: 'username' } },
        );
        return me.username;
      });
      return { credentials: { api_key: apiKey, token }, account };
    },
  },

  asana: {
    clientEnv: 'ASANA',
    authorizeUrl: 'https://app.asana.com/-/oauth_authorize',
    tokenUrl: 'https://app.asana.com/-/oauth_token',
    pkce: true,
    finish(ctx) {
      const data = ctx.token.data as
        | { name?: string; email?: string }
        | undefined;
      return Promise.resolve({
        credentials: { token: accessToken(ctx) },
        account: data?.email ?? data?.name ?? '',
      });
    },
  },

  todoist: {
    clientEnv: 'TODOIST',
    authorizeUrl: 'https://todoist.com/oauth/authorize',
    tokenUrl: 'https://todoist.com/oauth/access_token',
    scopes: ['data:read_write'],
    scopeSeparator: ',',
    finish(ctx) {
      return Promise.resolve({ credentials: { token: accessToken(ctx) } });
    },
  },

  clickup: {
    clientEnv: 'CLICKUP',
    authorizeUrl: 'https://app.clickup.com/api',
    tokenUrl: 'https://api.clickup.com/api/v2/oauth/token',
    tokenRequest: 'query',
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ user: { username: string } }>(
          'https://api.clickup.com/api/v2/user',
          { headers: { Authorization: token } },
        );
        return me.user.username;
      });
      return { credentials: { token }, account };
    },
  },

  airtable: {
    clientEnv: 'AIRTABLE',
    authorizeUrl: 'https://airtable.com/oauth2/v1/authorize',
    tokenUrl: 'https://airtable.com/oauth2/v1/token',
    scopes: [
      'data.records:read',
      'data.records:write',
      'schema.bases:read',
      'user.email:read',
    ],
    pkce: true,
    tokenRequest: 'form-basic',
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ email?: string }>(
          'https://api.airtable.com/v0/meta/whoami',
          { headers: bearer(token) },
        );
        return me.email ?? '';
      });
      return { credentials: { token }, account };
    },
  },

  monday: {
    clientEnv: 'MONDAY',
    authorizeUrl: 'https://auth.monday.com/oauth2/authorize',
    tokenUrl: 'https://auth.monday.com/oauth2/token',
    scopes: ['me:read', 'boards:read', 'boards:write', 'updates:write'],
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const res = await ctx.http.request<{
          data: { me: { account: { name: string } } };
        }>('https://api.monday.com/v2', {
          method: 'POST',
          headers: { Authorization: token },
          json: { query: '{ me { account { name } } }' },
        });
        return res.data.me.account.name;
      });
      return { credentials: { token }, account };
    },
  },

  calendly: {
    clientEnv: 'CALENDLY',
    authorizeUrl: 'https://auth.calendly.com/oauth/authorize',
    tokenUrl: 'https://auth.calendly.com/oauth/token',
    pkce: true,
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ resource: { email: string } }>(
          'https://api.calendly.com/users/me',
          { headers: bearer(token) },
        );
        return me.resource.email;
      });
      return { credentials: { token }, account };
    },
  },

  figma: {
    clientEnv: 'FIGMA',
    authorizeUrl: 'https://www.figma.com/oauth',
    tokenUrl: 'https://api.figma.com/v1/oauth/token',
    scopes: [
      'current_user:read',
      'file_content:read',
      'file_metadata:read',
      'file_comments:read',
      'file_comments:write',
    ],
    tokenRequest: 'form-basic',
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ handle: string }>(
          'https://api.figma.com/v1/me',
          { headers: bearer(token) },
        );
        return me.handle;
      });
      return { credentials: { token }, account };
    },
  },

  hubspot: {
    clientEnv: 'HUBSPOT',
    authorizeUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
    scopes: [
      'oauth',
      'crm.objects.contacts.read',
      'crm.objects.contacts.write',
      'crm.objects.companies.read',
      'crm.objects.deals.read',
    ],
    async finish(ctx) {
      const token = accessToken(ctx);
      const account = await tryLabel(async () => {
        const info = await ctx.http.request<{ hub_domain: string }>(
          `https://api.hubapi.com/oauth/v1/access-tokens/${encodeURIComponent(token)}`,
        );
        return info.hub_domain;
      });
      return { credentials: { token }, account };
    },
  },

  intercom: {
    clientEnv: 'INTERCOM',
    authorizeUrl: 'https://app.intercom.com/oauth',
    tokenUrl: 'https://api.intercom.io/auth/eagle/token',
    async finish(ctx) {
      const token = str(ctx.token.access_token) || str(ctx.token.token);
      if (!token) throw new Error('Intercom did not return a token.');
      const account = await tryLabel(async () => {
        const me = await ctx.http.request<{ app?: { name: string } }>(
          'https://api.intercom.io/me',
          { headers: bearer(token) },
        );
        return me.app?.name ?? '';
      });
      return { credentials: { token }, account };
    },
  },

  mailchimp: {
    clientEnv: 'MAILCHIMP',
    authorizeUrl: 'https://login.mailchimp.com/oauth2/authorize',
    tokenUrl: 'https://login.mailchimp.com/oauth2/token',
    tokenField: 'api_key',
    async finish(ctx) {
      const token = accessToken(ctx);
      const meta = await ctx.http.request<{ dc: string; accountname: string }>(
        'https://login.mailchimp.com/oauth2/metadata',
        { headers: { Authorization: `OAuth ${token}` } },
      );
      if (!/^[a-z]+\d+$/.test(meta.dc)) {
        throw new Error('Mailchimp returned an unknown data center.');
      }
      return {
        credentials: { api_key: token, dc: meta.dc },
        account: meta.accountname,
      };
    },
  },

  pipedrive: {
    clientEnv: 'PIPEDRIVE',
    authorizeUrl: 'https://oauth.pipedrive.com/oauth/authorize',
    tokenUrl: 'https://oauth.pipedrive.com/oauth/token',
    tokenRequest: 'form-basic',
    tokenField: 'api_token',
    finish(ctx) {
      const token = accessToken(ctx);
      const apiDomain = new URL(str(ctx.token.api_domain));
      if (
        apiDomain.protocol !== 'https:' ||
        !apiDomain.hostname.endsWith('.pipedrive.com')
      ) {
        throw new Error('Pipedrive returned an unexpected API domain.');
      }
      return Promise.resolve({
        credentials: { api_token: token, api_domain: apiDomain.origin },
        account: apiDomain.hostname.replace('.pipedrive.com', ''),
      });
    },
  },

  shopify: {
    clientEnv: 'SHOPIFY',
    authorizeUrl: (pre) =>
      `https://${normalizeHostUnder(pre.shop, '.myshopify.com', 'Shopify store')}/admin/oauth/authorize`,
    tokenUrl: (pre) =>
      `https://${normalizeHostUnder(pre.shop, '.myshopify.com', 'Shopify store')}/admin/oauth/access_token`,
    scopes: ['read_products', 'read_orders', 'read_customers'],
    scopeSeparator: ',',
    tokenRequest: 'json',
    preFields: [
      {
        key: 'shop',
        label: 'Store',
        secret: false,
        placeholder: 'your-store.myshopify.com',
      },
    ],
    finish(ctx) {
      const shop = normalizeHostUnder(
        ctx.pre.shop,
        '.myshopify.com',
        'Shopify store',
      );
      return Promise.resolve({
        credentials: { shop, access_token: accessToken(ctx) },
        account: shop,
      });
    },
    tokenField: 'access_token',
  },
};

/** Public-data APIs the operator can pay for once, so users need no key. */
export const SERVER_KEYS: Record<string, Record<string, string>> = {
  brave_search: { api_key: 'BRAVE_SEARCH_API_KEY' },
  tavily: { api_key: 'TAVILY_API_KEY' },
  naver_search: {
    client_id: 'NAVER_CLIENT_ID',
    client_secret: 'NAVER_CLIENT_SECRET',
  },
  kakao: { rest_api_key: 'KAKAO_REST_API_KEY' },
  youtube: { api_key: 'YOUTUBE_API_KEY' },
  newsapi: { api_key: 'NEWSAPI_KEY' },
  reddit: {
    client_id: 'REDDIT_CLIENT_ID',
    client_secret: 'REDDIT_CLIENT_SECRET',
  },
  tmdb: { token: 'TMDB_TOKEN' },
  google_maps: { api_key: 'GOOGLE_MAPS_API_KEY' },
  coingecko: { api_key: 'COINGECKO_API_KEY' },
};
