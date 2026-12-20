import { assertPublicHttpsUrl } from '../http/connector-http';
import type { ToolExecutionContext } from '../types/connector.types';
import {
  pathSegment,
  bearer,
  defineConnector,
  limitArg,
  LIMIT_PARAM,
  optionalString,
  params,
  requireString,
  truncate,
} from './helpers';

const enc = pathSegment;

/* ----------------------------------------------------------------- GitHub */

const GITHUB_API = 'https://api.github.com';

function githubHeaders(ctx: ToolExecutionContext) {
  return {
    ...bearer(ctx.credentials.token),
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

type GithubRepo = {
  full_name: string;
  description: string | null;
  html_url: string;
  stargazers_count: number;
  language: string | null;
  updated_at: string;
  open_issues_count?: number;
  default_branch?: string;
};

type GithubIssue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  user?: { login: string };
  repository_url?: string;
  pull_request?: unknown;
  updated_at: string;
  body?: string | null;
};

const mapRepo = (r: GithubRepo) => ({
  name: r.full_name,
  description: r.description,
  url: r.html_url,
  stars: r.stargazers_count,
  language: r.language,
  openIssues: r.open_issues_count,
  defaultBranch: r.default_branch,
  updatedAt: r.updated_at,
});

const mapIssue = (i: GithubIssue) => ({
  number: i.number,
  title: i.title,
  url: i.html_url,
  state: i.state,
  author: i.user?.login,
  kind: i.pull_request ? 'pull_request' : 'issue',
  repository: i.repository_url?.replace(`${GITHUB_API}/repos/`, ''),
  updatedAt: i.updated_at,
});

export const githubConnector = defineConnector({
  id: 'github',
  name: 'GitHub',
  category: 'developer',
  description:
    'Search repositories, issues and pull requests; read files; open issues.',
  docsUrl: 'https://github.com/settings/personal-access-tokens',
  authFields: [
    {
      key: 'token',
      label: 'Personal access token',
      secret: true,
      placeholder: 'github_pat_...',
    },
  ],
  tools: [
    {
      name: 'search_repositories',
      description:
        'Search GitHub repositories by keyword or GitHub search syntax.',
      access: 'read',
      parameters: params(
        {
          query: {
            type: 'string',
            description: 'Search query, e.g. "nestjs stars:>1000".',
          },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ items: GithubRepo[] }>(
          `${GITHUB_API}/search/repositories`,
          {
            headers: githubHeaders(ctx),
            query: {
              q: requireString(args, 'query'),
              per_page: limitArg(args),
            },
          },
        );
        return res.items.map(mapRepo);
      },
    },
    {
      name: 'search_issues',
      description:
        'Search issues and pull requests. Supports GitHub syntax such as "repo:owner/name is:open label:bug" or "is:pr author:@me".',
      access: 'read',
      parameters: params(
        {
          query: { type: 'string', description: 'GitHub issue search query.' },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ items: GithubIssue[] }>(
          `${GITHUB_API}/search/issues`,
          {
            headers: githubHeaders(ctx),
            query: {
              q: requireString(args, 'query'),
              per_page: limitArg(args),
            },
          },
        );
        return res.items.map(mapIssue);
      },
    },
    {
      name: 'list_my_issues',
      description:
        'List open issues and pull requests assigned to the connected user.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<GithubIssue[]>(
          `${GITHUB_API}/issues`,
          {
            headers: githubHeaders(ctx),
            query: {
              filter: 'assigned',
              state: 'open',
              per_page: limitArg(args, 10, 50),
            },
          },
        );
        return res.map(mapIssue);
      },
    },
    {
      name: 'get_repository',
      description: 'Get details about one repository.',
      access: 'read',
      parameters: params(
        { owner: { type: 'string' }, repo: { type: 'string' } },
        ['owner', 'repo'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<GithubRepo>(
          `${GITHUB_API}/repos/${enc(requireString(args, 'owner'))}/${enc(requireString(args, 'repo'))}`,
          { headers: githubHeaders(ctx) },
        );
        return mapRepo(res);
      },
    },
    {
      name: 'get_file',
      description: 'Read a text file from a repository.',
      access: 'read',
      parameters: params(
        {
          owner: { type: 'string' },
          repo: { type: 'string' },
          path: { type: 'string', description: 'File path, e.g. README.md.' },
          ref: {
            type: 'string',
            description: 'Branch, tag or commit (optional).',
          },
        },
        ['owner', 'repo', 'path'],
      ),
      async execute(args, ctx) {
        const path = requireString(args, 'path')
          .split('/')
          .filter(Boolean)
          .map(enc)
          .join('/');
        const res = await ctx.http.request<{
          content?: string;
          encoding?: string;
          html_url: string;
          size: number;
        }>(
          `${GITHUB_API}/repos/${enc(requireString(args, 'owner'))}/${enc(requireString(args, 'repo'))}/contents/${path}`,
          {
            headers: githubHeaders(ctx),
            query: { ref: optionalString(args, 'ref') },
          },
        );
        const text =
          res.content && res.encoding === 'base64'
            ? Buffer.from(res.content, 'base64').toString('utf8')
            : '';
        return {
          url: res.html_url,
          size: res.size,
          content: truncate(text, 6000),
        };
      },
    },
    {
      name: 'create_issue',
      description: 'Open a new issue in a repository.',
      access: 'write',
      parameters: params(
        {
          owner: { type: 'string' },
          repo: { type: 'string' },
          title: { type: 'string' },
          body: { type: 'string', description: 'Markdown body (optional).' },
        },
        ['owner', 'repo', 'title'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<GithubIssue>(
          `${GITHUB_API}/repos/${enc(requireString(args, 'owner'))}/${enc(requireString(args, 'repo'))}/issues`,
          {
            method: 'POST',
            headers: githubHeaders(ctx),
            json: {
              title: requireString(args, 'title'),
              body: optionalString(args, 'body'),
            },
          },
        );
        return mapIssue(res);
      },
    },
  ],
});

/* ----------------------------------------------------------------- GitLab */

function gitlabHeaders(ctx: ToolExecutionContext): Record<string, string> {
  return ctx.credentials.__auth === 'oauth'
    ? bearer(ctx.credentials.token)
    : { 'PRIVATE-TOKEN': ctx.credentials.token };
}

async function gitlabBase(ctx: ToolExecutionContext): Promise<string> {
  const raw = ctx.credentials.base_url?.trim() || 'https://gitlab.com';
  if (raw.replace(/\/+$/, '') === 'https://gitlab.com')
    return 'https://gitlab.com/api/v4';
  const url = await assertPublicHttpsUrl(raw);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/api/v4`;
}

type GitlabIssue = {
  iid: number;
  title: string;
  web_url: string;
  state: string;
  references?: { full?: string };
  updated_at: string;
  author?: { username: string };
};

const mapGitlabIssue = (i: GitlabIssue) => ({
  ref: i.references?.full,
  title: i.title,
  url: i.web_url,
  state: i.state,
  author: i.author?.username,
  updatedAt: i.updated_at,
});

export const gitlabConnector = defineConnector({
  id: 'gitlab',
  name: 'GitLab',
  category: 'developer',
  description:
    'Find projects, assigned issues and merge requests; open issues.',
  docsUrl: 'https://gitlab.com/-/user_settings/personal_access_tokens',
  authFields: [
    {
      key: 'token',
      label: 'Personal access token',
      secret: true,
      placeholder: 'glpat-...',
    },
    {
      key: 'base_url',
      label: 'GitLab URL',
      secret: false,
      optional: true,
      placeholder: 'https://gitlab.com',
      helpText: 'Only for self-managed GitLab.',
    },
  ],
  tools: [
    {
      name: 'search_projects',
      description: 'Search projects the user is a member of.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<
          {
            path_with_namespace: string;
            description: string | null;
            web_url: string;
            id: number;
            last_activity_at: string;
          }[]
        >(`${await gitlabBase(ctx)}/projects`, {
          headers: gitlabHeaders(ctx),
          publicHostOnly: true,
          query: {
            search: requireString(args, 'query'),
            membership: true,
            per_page: limitArg(args),
          },
        });
        return res.map((p) => ({
          id: p.id,
          name: p.path_with_namespace,
          description: p.description,
          url: p.web_url,
          lastActivityAt: p.last_activity_at,
        }));
      },
    },
    {
      name: 'list_my_issues',
      description: 'List open issues assigned to the user.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<GitlabIssue[]>(
          `${await gitlabBase(ctx)}/issues`,
          {
            headers: gitlabHeaders(ctx),
            publicHostOnly: true,
            query: {
              scope: 'assigned_to_me',
              state: 'opened',
              per_page: limitArg(args, 10, 50),
            },
          },
        );
        return res.map(mapGitlabIssue);
      },
    },
    {
      name: 'list_my_merge_requests',
      description:
        'List open merge requests assigned to the user or awaiting their review.',
      access: 'read',
      parameters: params({
        role: {
          type: 'string',
          enum: ['assignee', 'reviewer'],
          description: 'Default assignee.',
        },
        limit: LIMIT_PARAM,
      }),
      async execute(args, ctx) {
        const reviewer = optionalString(args, 'role') === 'reviewer';
        const base = await gitlabBase(ctx);
        const user = reviewer
          ? await ctx.http.request<{ id: number }>(`${base}/user`, {
              headers: gitlabHeaders(ctx),
              publicHostOnly: true,
            })
          : undefined;
        const res = await ctx.http.request<GitlabIssue[]>(
          `${base}/merge_requests`,
          {
            headers: gitlabHeaders(ctx),
            publicHostOnly: true,
            query: {
              state: 'opened',
              scope: reviewer ? 'all' : 'assigned_to_me',
              reviewer_id: user?.id,
              per_page: limitArg(args, 10, 50),
            },
          },
        );
        return res.map(mapGitlabIssue);
      },
    },
    {
      name: 'create_issue',
      description:
        'Open an issue in a project (use the numeric id or "group/project" path).',
      access: 'write',
      parameters: params(
        {
          project: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
        },
        ['project', 'title'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<GitlabIssue>(
          `${await gitlabBase(ctx)}/projects/${enc(requireString(args, 'project'))}/issues`,
          {
            method: 'POST',
            headers: gitlabHeaders(ctx),
            publicHostOnly: true,
            json: {
              title: requireString(args, 'title'),
              description: optionalString(args, 'description'),
            },
          },
        );
        return mapGitlabIssue(res);
      },
    },
  ],
});

/* ----------------------------------------------------------------- Sentry */

export const sentryConnector = defineConnector({
  id: 'sentry',
  name: 'Sentry',
  category: 'developer',
  description: 'See unresolved errors and projects in a Sentry organization.',
  docsUrl: 'https://sentry.io/settings/account/api/auth-tokens/',
  authFields: [
    {
      key: 'token',
      label: 'Auth token',
      secret: true,
      placeholder: 'sntrys_...',
    },
    {
      key: 'organization',
      label: 'Organization slug',
      secret: false,
      placeholder: 'my-org',
    },
    {
      key: 'region',
      label: 'Data region',
      secret: false,
      optional: true,
      placeholder: 'us',
      helpText: '"us" (default) or "de".',
    },
  ],
  tools: [
    {
      name: 'list_issues',
      description:
        'List issues, newest activity first. Defaults to unresolved issues.',
      access: 'read',
      parameters: params({
        query: {
          type: 'string',
          description: 'Sentry search, default "is:unresolved".',
        },
        project: {
          type: 'string',
          description: 'Project slug to filter (optional).',
        },
        limit: LIMIT_PARAM,
      }),
      async execute(args, ctx) {
        const host =
          ctx.credentials.region?.trim().toLowerCase() === 'de'
            ? 'de.sentry.io'
            : 'sentry.io';
        const project = optionalString(args, 'project');
        const query = [
          optionalString(args, 'query') ?? 'is:unresolved',
          project ? `project:${project}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        const res = await ctx.http.request<
          {
            shortId: string;
            title: string;
            culprit: string;
            permalink: string;
            count: string;
            userCount: number;
            lastSeen: string;
            level: string;
          }[]
        >(
          `https://${host}/api/0/organizations/${enc(ctx.credentials.organization)}/issues/`,
          {
            headers: bearer(ctx.credentials.token),
            query: { query, limit: limitArg(args, 10, 50), sort: 'date' },
          },
        );
        return res.map((i) => ({
          id: i.shortId,
          title: i.title,
          culprit: i.culprit,
          level: i.level,
          events: i.count,
          users: i.userCount,
          lastSeen: i.lastSeen,
          url: i.permalink,
        }));
      },
    },
    {
      name: 'list_projects',
      description: 'List projects in the organization.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const host =
          ctx.credentials.region?.trim().toLowerCase() === 'de'
            ? 'de.sentry.io'
            : 'sentry.io';
        const res = await ctx.http.request<
          { slug: string; name: string; platform: string | null }[]
        >(
          `https://${host}/api/0/organizations/${enc(ctx.credentials.organization)}/projects/`,
          { headers: bearer(ctx.credentials.token) },
        );
        return res.map((p) => ({
          slug: p.slug,
          name: p.name,
          platform: p.platform,
        }));
      },
    },
  ],
});

/* ----------------------------------------------------------------- Vercel */

const VERCEL_API = 'https://api.vercel.com';

export const vercelConnector = defineConnector({
  id: 'vercel',
  name: 'Vercel',
  category: 'developer',
  description: 'List projects and check deployment status.',
  docsUrl: 'https://vercel.com/account/settings/tokens',
  authFields: [
    { key: 'token', label: 'Access token', secret: true },
    {
      key: 'team_id',
      label: 'Team ID',
      secret: false,
      optional: true,
      placeholder: 'team_...',
    },
  ],
  tools: [
    {
      name: 'list_projects',
      description: 'List Vercel projects.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          projects: {
            id: string;
            name: string;
            framework: string | null;
            updatedAt: number;
          }[];
        }>(`${VERCEL_API}/v9/projects`, {
          headers: bearer(ctx.credentials.token),
          query: {
            limit: limitArg(args, 10, 50),
            teamId: ctx.credentials.team_id,
          },
        });
        return res.projects.map((p) => ({
          id: p.id,
          name: p.name,
          framework: p.framework,
          updatedAt: new Date(p.updatedAt).toISOString(),
        }));
      },
    },
    {
      name: 'list_deployments',
      description: 'List recent deployments, optionally for one project.',
      access: 'read',
      parameters: params({
        project_id: {
          type: 'string',
          description: 'Project id or name (optional).',
        },
        limit: LIMIT_PARAM,
      }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          deployments: {
            uid: string;
            name: string;
            url: string;
            state?: string;
            readyState?: string;
            target: string | null;
            created: number;
          }[];
        }>(`${VERCEL_API}/v6/deployments`, {
          headers: bearer(ctx.credentials.token),
          query: {
            limit: limitArg(args),
            projectId: optionalString(args, 'project_id'),
            teamId: ctx.credentials.team_id,
          },
        });
        return res.deployments.map((d) => ({
          id: d.uid,
          project: d.name,
          url: `https://${d.url}`,
          state: d.state ?? d.readyState,
          target: d.target ?? 'preview',
          createdAt: new Date(d.created).toISOString(),
        }));
      },
    },
  ],
});

/* ------------------------------------------------------------- Cloudflare */

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';

export const cloudflareConnector = defineConnector({
  id: 'cloudflare',
  name: 'Cloudflare',
  category: 'developer',
  description: 'List zones and DNS records; purge a zone cache.',
  docsUrl: 'https://dash.cloudflare.com/profile/api-tokens',
  authFields: [{ key: 'token', label: 'API token', secret: true }],
  tools: [
    {
      name: 'list_zones',
      description: 'List domains (zones) in the account.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          result: {
            id: string;
            name: string;
            status: string;
            plan?: { name: string };
          }[];
        }>(`${CLOUDFLARE_API}/zones`, {
          headers: bearer(ctx.credentials.token),
          query: { per_page: limitArg(args, 20, 50) },
        });
        return res.result.map((z) => ({
          id: z.id,
          name: z.name,
          status: z.status,
          plan: z.plan?.name,
        }));
      },
    },
    {
      name: 'list_dns_records',
      description: 'List DNS records of a zone.',
      access: 'read',
      parameters: params({ zone_id: { type: 'string' }, limit: LIMIT_PARAM }, [
        'zone_id',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          result: {
            type: string;
            name: string;
            content: string;
            proxied: boolean;
            ttl: number;
          }[];
        }>(
          `${CLOUDFLARE_API}/zones/${enc(requireString(args, 'zone_id'))}/dns_records`,
          {
            headers: bearer(ctx.credentials.token),
            query: { per_page: limitArg(args, 20, 100) },
          },
        );
        return res.result.map((r) => ({
          type: r.type,
          name: r.name,
          content: r.content,
          proxied: r.proxied,
          ttl: r.ttl,
        }));
      },
    },
    {
      name: 'purge_cache',
      description: 'Purge every cached file of a zone.',
      access: 'write',
      parameters: params({ zone_id: { type: 'string' } }, ['zone_id']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ success: boolean }>(
          `${CLOUDFLARE_API}/zones/${enc(requireString(args, 'zone_id'))}/purge_cache`,
          {
            method: 'POST',
            headers: bearer(ctx.credentials.token),
            json: { purge_everything: true },
          },
        );
        return { success: res.success };
      },
    },
  ],
});

/* -------------------------------------------------------------- PagerDuty */

const PAGERDUTY_API = 'https://api.pagerduty.com';

export const pagerdutyConnector = defineConnector({
  id: 'pagerduty',
  name: 'PagerDuty',
  category: 'developer',
  description: 'See open incidents and who is on call.',
  docsUrl: 'https://support.pagerduty.com/main/docs/api-access-keys',
  authFields: [{ key: 'token', label: 'API key', secret: true }],
  tools: [
    {
      name: 'list_incidents',
      description: 'List triggered and acknowledged incidents.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          incidents: {
            incident_number: number;
            title: string;
            status: string;
            urgency: string;
            html_url: string;
            created_at: string;
            service?: { summary: string };
          }[];
        }>(`${PAGERDUTY_API}/incidents`, {
          headers: { Authorization: `Token token=${ctx.credentials.token}` },
          query: {
            'statuses[]': ['triggered', 'acknowledged'],
            limit: limitArg(args, 10, 50),
          },
        });
        return res.incidents.map((i) => ({
          number: i.incident_number,
          title: i.title,
          status: i.status,
          urgency: i.urgency,
          service: i.service?.summary,
          createdAt: i.created_at,
          url: i.html_url,
        }));
      },
    },
    {
      name: 'list_oncalls',
      description: 'List who is currently on call.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          oncalls: {
            user?: { summary: string };
            schedule?: { summary: string } | null;
            escalation_policy?: { summary: string };
            escalation_level: number;
            end: string | null;
          }[];
        }>(`${PAGERDUTY_API}/oncalls`, {
          headers: { Authorization: `Token token=${ctx.credentials.token}` },
          query: { limit: limitArg(args, 10, 50) },
        });
        return res.oncalls.map((o) => ({
          user: o.user?.summary,
          schedule: o.schedule?.summary,
          escalationPolicy: o.escalation_policy?.summary,
          level: o.escalation_level,
          until: o.end,
        }));
      },
    },
  ],
});

export const developerConnectors = [
  githubConnector,
  gitlabConnector,
  sentryConnector,
  vercelConnector,
  cloudflareConnector,
  pagerdutyConnector,
];
