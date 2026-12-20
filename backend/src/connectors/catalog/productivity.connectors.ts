import { normalizeHostUnder } from '../http/connector-http';
import type { ToolArgs, ToolExecutionContext } from '../types/connector.types';
import {
  pathSegment,
  bearer,
  defineConnector,
  limitArg,
  LIMIT_PARAM,
  optionalString,
  params,
  requireString,
  ToolArgumentError,
  stripHtml,
  truncate,
} from './helpers';

const enc = pathSegment;

/* ----------------------------------------------------------------- Notion */

const NOTION_API = 'https://api.notion.com/v1';
const notionHeaders = (ctx: ToolExecutionContext) => ({
  ...bearer(ctx.credentials.token),
  'Notion-Version': '2022-06-28',
});

type NotionRichText = { plain_text: string };
type NotionResult = {
  object: 'page' | 'database';
  id: string;
  url: string;
  last_edited_time: string;
  properties?: Record<string, { type: string; title?: NotionRichText[] }>;
  title?: NotionRichText[];
};

function notionTitle(r: NotionResult): string {
  if (r.title) return r.title.map((t) => t.plain_text).join('');
  const titleProp = Object.values(r.properties ?? {}).find(
    (p) => p.type === 'title',
  );
  return titleProp?.title?.map((t) => t.plain_text).join('') ?? '';
}

export const notionConnector = defineConnector({
  id: 'notion',
  name: 'Notion',
  category: 'productivity',
  description:
    'Search pages, read page text and create pages in shared Notion pages.',
  docsUrl: 'https://www.notion.so/profile/integrations',
  authFields: [
    {
      key: 'token',
      label: 'Internal integration secret',
      secret: true,
      placeholder: 'ntn_...',
      helpText: 'Share the pages you want with the integration in Notion.',
    },
  ],
  tools: [
    {
      name: 'search',
      description: 'Search pages and databases by title.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ results: NotionResult[] }>(
          `${NOTION_API}/search`,
          {
            method: 'POST',
            headers: notionHeaders(ctx),
            json: {
              query: requireString(args, 'query'),
              page_size: limitArg(args, 10, 50),
            },
          },
        );
        return res.results.map((r) => ({
          id: r.id,
          type: r.object,
          title: notionTitle(r),
          url: r.url,
          lastEditedAt: r.last_edited_time,
        }));
      },
    },
    {
      name: 'read_page',
      description: 'Read the text content of a page.',
      access: 'read',
      parameters: params({ page_id: { type: 'string' } }, ['page_id']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          results: ({ type: string } & Record<
            string,
            { rich_text?: NotionRichText[] } | string | boolean
          >)[];
        }>(
          `${NOTION_API}/blocks/${enc(requireString(args, 'page_id'))}/children`,
          {
            headers: notionHeaders(ctx),
            query: { page_size: 100 },
          },
        );
        const lines = res.results
          .map((block) => {
            const body = block[block.type];
            if (
              body &&
              typeof body === 'object' &&
              'rich_text' in body &&
              body.rich_text
            ) {
              return body.rich_text.map((t) => t.plain_text).join('');
            }
            return '';
          })
          .filter(Boolean);
        return { text: truncate(lines.join('\n'), 6000) };
      },
    },
    {
      name: 'create_page',
      description: 'Create a page under an existing page.',
      access: 'write',
      parameters: params(
        {
          parent_page_id: { type: 'string' },
          title: { type: 'string' },
          content: {
            type: 'string',
            description: 'Plain text; each line becomes a paragraph.',
          },
        },
        ['parent_page_id', 'title'],
      ),
      async execute(args, ctx) {
        const content = optionalString(args, 'content') ?? '';
        const children = content
          .split('\n')
          .filter((line) => line.trim())
          .slice(0, 100)
          .map((line) => ({
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                { type: 'text', text: { content: line.slice(0, 2000) } },
              ],
            },
          }));
        const res = await ctx.http.request<NotionResult>(
          `${NOTION_API}/pages`,
          {
            method: 'POST',
            headers: notionHeaders(ctx),
            json: {
              parent: { page_id: requireString(args, 'parent_page_id') },
              properties: {
                title: {
                  title: [{ text: { content: requireString(args, 'title') } }],
                },
              },
              children,
            },
          },
        );
        return { id: res.id, url: res.url };
      },
    },
  ],
});

/* ----------------------------------------------------------------- Linear */

async function linearQuery<T>(
  ctx: ToolExecutionContext,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await ctx.http.request<{
    data?: T;
    errors?: { message: string }[];
  }>('https://api.linear.app/graphql', {
    method: 'POST',
    // Personal API keys go bare; sign-in (OAuth) tokens need Bearer.
    headers:
      ctx.credentials.__auth === 'oauth'
        ? bearer(ctx.credentials.api_key)
        : { Authorization: ctx.credentials.api_key },
    json: { query, variables },
  });
  if (res.errors?.length)
    throw new Error(res.errors.map((e) => e.message).join('; '));
  return res.data as T;
}

type LinearIssue = {
  identifier: string;
  title: string;
  url: string;
  priorityLabel?: string;
  dueDate?: string | null;
  state?: { name: string };
  assignee?: { name: string } | null;
};

const LINEAR_ISSUE_FIELDS =
  'identifier title url priorityLabel dueDate state { name } assignee { name }';

export const linearConnector = defineConnector({
  id: 'linear',
  name: 'Linear',
  category: 'productivity',
  description: 'Find and create Linear issues.',
  docsUrl: 'https://linear.app/settings/account/security',
  authFields: [
    {
      key: 'api_key',
      label: 'Personal API key',
      secret: true,
      placeholder: 'lin_api_...',
    },
  ],
  tools: [
    {
      name: 'list_my_issues',
      description: 'List my open assigned issues.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const data = await linearQuery<{
          viewer: { assignedIssues: { nodes: LinearIssue[] } };
        }>(
          ctx,
          `query($first: Int!) { viewer { assignedIssues(first: $first, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { ${LINEAR_ISSUE_FIELDS} } } } }`,
          { first: limitArg(args, 10, 50) },
        );
        return data.viewer.assignedIssues.nodes;
      },
    },
    {
      name: 'search_issues',
      description: 'Search issues by text.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const data = await linearQuery<{
          searchIssues: { nodes: LinearIssue[] };
        }>(
          ctx,
          `query($term: String!, $first: Int!) { searchIssues(term: $term, first: $first) { nodes { ${LINEAR_ISSUE_FIELDS} } } }`,
          { term: requireString(args, 'query'), first: limitArg(args) },
        );
        return data.searchIssues.nodes;
      },
    },
    {
      name: 'list_teams',
      description: 'List teams (needed to create an issue).',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const data = await linearQuery<{
          teams: { nodes: { id: string; key: string; name: string }[] };
        }>(ctx, 'query { teams { nodes { id key name } } }');
        return data.teams.nodes;
      },
    },
    {
      name: 'create_issue',
      description: 'Create an issue in a team. team_id comes from list_teams.',
      access: 'write',
      parameters: params(
        {
          team_id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
        },
        ['team_id', 'title'],
      ),
      async execute(args, ctx) {
        const data = await linearQuery<{
          issueCreate: { success: boolean; issue: LinearIssue };
        }>(
          ctx,
          `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${LINEAR_ISSUE_FIELDS} } } }`,
          {
            input: {
              teamId: requireString(args, 'team_id'),
              title: requireString(args, 'title'),
              description: optionalString(args, 'description'),
            },
          },
        );
        return data.issueCreate.issue;
      },
    },
  ],
});

/* ------------------------------------------------------ Jira & Confluence */

const ATLASSIAN_AUTH_FIELDS = [
  {
    key: 'site',
    label: 'Site',
    secret: false,
    placeholder: 'your-team.atlassian.net',
  },
  { key: 'email', label: 'Account email', secret: false },
  { key: 'api_token', label: 'API token', secret: true },
];

function atlassian(
  ctx: ToolExecutionContext,
  product: 'jira' | 'confluence' = 'jira',
) {
  const host = normalizeHostUnder(
    ctx.credentials.site,
    '.atlassian.net',
    'Atlassian site',
  );
  const web = `https://${host}`;
  if (ctx.credentials.__auth === 'oauth') {
    const cloudId = ctx.credentials.cloud_id ?? '';
    if (!/^[0-9a-f-]{8,64}$/i.test(cloudId))
      throw new Error('Atlassian sign-in is missing its site id.');
    return {
      base: `https://api.atlassian.com/ex/${product}/${cloudId}`,
      web,
      auth: { headers: bearer(ctx.credentials.token) },
    };
  }
  return {
    base: web,
    web,
    auth: {
      basicAuth: [ctx.credentials.email, ctx.credentials.api_token] as [
        string,
        string,
      ],
    },
  };
}

type AdfNode = { type?: string; text?: string; content?: AdfNode[] };

export function adfToText(node: AdfNode | null | undefined): string {
  if (!node) return '';
  if (node.text) return node.text;
  const inner = (node.content ?? []).map(adfToText).join('');
  return node.type === 'paragraph' ||
    node.type === 'heading' ||
    node.type === 'listItem'
    ? `${inner}\n`
    : inner;
}

export function textToAdf(text: string) {
  return {
    type: 'doc',
    version: 1,
    content: text
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: line }],
      })),
  };
}

type JiraIssue = {
  key: string;
  fields: {
    summary: string;
    status?: { name: string };
    assignee?: { displayName: string } | null;
    priority?: { name: string } | null;
    updated?: string;
    description?: AdfNode | null;
  };
};

export const jiraConnector = defineConnector({
  id: 'jira',
  name: 'Jira',
  category: 'productivity',
  description:
    'Search issues with JQL, read issues, create issues and add comments.',
  docsUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
  authFields: ATLASSIAN_AUTH_FIELDS,
  tools: [
    {
      name: 'search_issues',
      description:
        'Search issues with JQL, e.g. "assignee = currentUser() AND statusCategory != Done".',
      access: 'read',
      parameters: params({ jql: { type: 'string' }, limit: LIMIT_PARAM }, [
        'jql',
      ]),
      async execute(args, ctx) {
        const { base, web, auth } = atlassian(ctx);
        const res = await ctx.http.request<{ issues: JiraIssue[] }>(
          `${base}/rest/api/3/search/jql`,
          {
            ...auth,
            followRedirects: false,
            query: {
              jql: requireString(args, 'jql'),
              maxResults: limitArg(args, 10, 50),
              fields: 'summary,status,assignee,priority,updated',
            },
          },
        );
        return res.issues.map((i) => ({
          key: i.key,
          summary: i.fields.summary,
          status: i.fields.status?.name,
          assignee: i.fields.assignee?.displayName ?? null,
          priority: i.fields.priority?.name,
          updatedAt: i.fields.updated,
          url: `${web}/browse/${i.key}`,
        }));
      },
    },
    {
      name: 'get_issue',
      description: 'Read one issue including its description.',
      access: 'read',
      parameters: params(
        { issue_key: { type: 'string', description: 'e.g. PROJ-123' } },
        ['issue_key'],
      ),
      async execute(args, ctx) {
        const { base, web, auth } = atlassian(ctx);
        const key = requireString(args, 'issue_key');
        const i = await ctx.http.request<JiraIssue>(
          `${base}/rest/api/3/issue/${enc(key)}`,
          {
            ...auth,
            followRedirects: false,
            query: {
              fields: 'summary,status,assignee,priority,updated,description',
            },
          },
        );
        return {
          key: i.key,
          summary: i.fields.summary,
          status: i.fields.status?.name,
          assignee: i.fields.assignee?.displayName ?? null,
          description: truncate(adfToText(i.fields.description).trim(), 4000),
          url: `${web}/browse/${i.key}`,
        };
      },
    },
    {
      name: 'create_issue',
      description: 'Create an issue in a project.',
      access: 'write',
      parameters: params(
        {
          project_key: { type: 'string' },
          summary: { type: 'string' },
          description: { type: 'string' },
          issue_type: { type: 'string', description: 'Default "Task".' },
        },
        ['project_key', 'summary'],
      ),
      async execute(args, ctx) {
        const { base, web, auth } = atlassian(ctx);
        const description = optionalString(args, 'description');
        const res = await ctx.http.request<{ key: string }>(
          `${base}/rest/api/3/issue`,
          {
            method: 'POST',
            ...auth,
            followRedirects: false,
            json: {
              fields: {
                project: { key: requireString(args, 'project_key') },
                summary: requireString(args, 'summary'),
                issuetype: {
                  name: optionalString(args, 'issue_type') ?? 'Task',
                },
                ...(description ? { description: textToAdf(description) } : {}),
              },
            },
          },
        );
        return { key: res.key, url: `${web}/browse/${res.key}` };
      },
    },
    {
      name: 'add_comment',
      description: 'Add a comment to an issue.',
      access: 'write',
      parameters: params(
        { issue_key: { type: 'string' }, comment: { type: 'string' } },
        ['issue_key', 'comment'],
      ),
      async execute(args, ctx) {
        const { base, auth } = atlassian(ctx);
        const res = await ctx.http.request<{ id: string }>(
          `${base}/rest/api/3/issue/${enc(requireString(args, 'issue_key'))}/comment`,
          {
            method: 'POST',
            ...auth,
            followRedirects: false,
            json: { body: textToAdf(requireString(args, 'comment')) },
          },
        );
        return { commentId: res.id };
      },
    },
  ],
});

export const confluenceConnector = defineConnector({
  id: 'confluence',
  name: 'Confluence',
  category: 'productivity',
  description: 'Search Confluence and read pages.',
  docsUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
  authFields: ATLASSIAN_AUTH_FIELDS,
  tools: [
    {
      name: 'search',
      description: 'Full-text search across pages.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const { base, web, auth } = atlassian(ctx, 'confluence');
        const term = requireString(args, 'query').replace(/["\\]/g, ' ');
        const res = await ctx.http.request<{
          results: {
            content?: { id: string; title: string; type: string };
            excerpt?: string;
            url?: string;
            lastModified?: string;
          }[];
        }>(`${base}/wiki/rest/api/search`, {
          ...auth,
          followRedirects: false,
          query: {
            cql: `type = page AND text ~ "${term}"`,
            limit: limitArg(args),
          },
        });
        return res.results.map((r) => ({
          id: r.content?.id,
          title: r.content?.title,
          excerpt: truncate(stripHtml(r.excerpt ?? ''), 300),
          url: r.url ? `${web}/wiki${r.url}` : undefined,
          lastModified: r.lastModified,
        }));
      },
    },
    {
      name: 'read_page',
      description: 'Read the text of a page by id.',
      access: 'read',
      parameters: params({ page_id: { type: 'string' } }, ['page_id']),
      async execute(args, ctx) {
        const { base, web, auth } = atlassian(ctx, 'confluence');
        const res = await ctx.http.request<{
          id: string;
          title: string;
          body?: { storage?: { value: string } };
          _links?: { webui?: string };
        }>(`${base}/wiki/api/v2/pages/${enc(requireString(args, 'page_id'))}`, {
          ...auth,
          followRedirects: false,
          query: { 'body-format': 'storage' },
        });
        return {
          title: res.title,
          url: res._links?.webui ? `${web}/wiki${res._links.webui}` : undefined,
          text: truncate(stripHtml(res.body?.storage?.value ?? ''), 6000),
        };
      },
    },
  ],
});

/* ----------------------------------------------------------------- Trello */

const TRELLO_API = 'https://api.trello.com/1';
const trelloAuth = (ctx: ToolExecutionContext) => ({
  key: ctx.credentials.api_key,
  token: ctx.credentials.token,
});

export const trelloConnector = defineConnector({
  id: 'trello',
  name: 'Trello',
  category: 'productivity',
  description: 'Browse boards, lists and cards; add cards.',
  docsUrl: 'https://trello.com/power-ups/admin',
  authFields: [
    { key: 'api_key', label: 'API key', secret: false },
    { key: 'token', label: 'Token', secret: true },
  ],
  tools: [
    {
      name: 'list_boards',
      description: 'List my open boards.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        return ctx.http.request<{ id: string; name: string; url: string }[]>(
          `${TRELLO_API}/members/me/boards`,
          {
            query: {
              ...trelloAuth(ctx),
              filter: 'open',
              fields: 'id,name,url',
            },
          },
        );
      },
    },
    {
      name: 'list_lists',
      description: 'List the lists (columns) on a board.',
      access: 'read',
      parameters: params({ board_id: { type: 'string' } }, ['board_id']),
      async execute(args, ctx) {
        return ctx.http.request<{ id: string; name: string }[]>(
          `${TRELLO_API}/boards/${enc(requireString(args, 'board_id'))}/lists`,
          { query: { ...trelloAuth(ctx), fields: 'id,name' } },
        );
      },
    },
    {
      name: 'list_cards',
      description: 'List open cards on a board.',
      access: 'read',
      parameters: params({ board_id: { type: 'string' }, limit: LIMIT_PARAM }, [
        'board_id',
      ]),
      async execute(args, ctx) {
        const cards = await ctx.http.request<
          {
            id: string;
            name: string;
            due: string | null;
            url: string;
            idList: string;
          }[]
        >(
          `${TRELLO_API}/boards/${enc(requireString(args, 'board_id'))}/cards`,
          { query: { ...trelloAuth(ctx), fields: 'id,name,due,url,idList' } },
        );
        return cards.slice(0, limitArg(args, 20, 100));
      },
    },
    {
      name: 'create_card',
      description: 'Add a card to a list.',
      access: 'write',
      parameters: params(
        {
          list_id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
        },
        ['list_id', 'name'],
      ),
      async execute(args, ctx) {
        const card = await ctx.http.request<{ id: string; url: string }>(
          `${TRELLO_API}/cards`,
          {
            method: 'POST',
            query: {
              ...trelloAuth(ctx),
              idList: requireString(args, 'list_id'),
              name: requireString(args, 'name'),
              desc: optionalString(args, 'description'),
            },
          },
        );
        return { id: card.id, url: card.url };
      },
    },
  ],
});

/* ------------------------------------------------------------------ Asana */

const ASANA_API = 'https://app.asana.com/api/1.0';

export const asanaConnector = defineConnector({
  id: 'asana',
  name: 'Asana',
  category: 'productivity',
  description: 'See my tasks and create tasks.',
  docsUrl: 'https://app.asana.com/0/my-apps',
  authFields: [{ key: 'token', label: 'Personal access token', secret: true }],
  tools: [
    {
      name: 'list_workspaces',
      description: 'List workspaces (needed for the other tools).',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const res = await ctx.http.request<{
          data: { gid: string; name: string }[];
        }>(`${ASANA_API}/workspaces`, {
          headers: bearer(ctx.credentials.token),
        });
        return res.data;
      },
    },
    {
      name: 'list_my_tasks',
      description: 'List my incomplete tasks in a workspace.',
      access: 'read',
      parameters: params(
        { workspace_gid: { type: 'string' }, limit: LIMIT_PARAM },
        ['workspace_gid'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: {
            gid: string;
            name: string;
            due_on: string | null;
            permalink_url: string;
          }[];
        }>(`${ASANA_API}/tasks`, {
          headers: bearer(ctx.credentials.token),
          query: {
            assignee: 'me',
            workspace: requireString(args, 'workspace_gid'),
            completed_since: 'now',
            opt_fields: 'name,due_on,permalink_url',
            limit: limitArg(args, 20, 100),
          },
        });
        return res.data;
      },
    },
    {
      name: 'create_task',
      description: 'Create a task assigned to me.',
      access: 'write',
      parameters: params(
        {
          workspace_gid: { type: 'string' },
          name: { type: 'string' },
          notes: { type: 'string' },
          due_on: { type: 'string', description: 'YYYY-MM-DD (optional).' },
        },
        ['workspace_gid', 'name'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: { gid: string; permalink_url: string };
        }>(`${ASANA_API}/tasks`, {
          method: 'POST',
          headers: bearer(ctx.credentials.token),
          query: { opt_fields: 'permalink_url' },
          json: {
            data: {
              workspace: requireString(args, 'workspace_gid'),
              name: requireString(args, 'name'),
              notes: optionalString(args, 'notes'),
              due_on: optionalString(args, 'due_on'),
              assignee: 'me',
            },
          },
        });
        return { gid: res.data.gid, url: res.data.permalink_url };
      },
    },
  ],
});

/* ---------------------------------------------------------------- Todoist */

const TODOIST_API = 'https://api.todoist.com/api/v1';

type TodoistTask = {
  id: string;
  content: string;
  description?: string;
  due?: { string?: string; date?: string } | null;
  priority: number;
};
const mapTodoist = (t: TodoistTask) => ({
  id: t.id,
  content: t.content,
  due: t.due?.string ?? t.due?.date ?? null,
  priority: t.priority,
});

export const todoistConnector = defineConnector({
  id: 'todoist',
  name: 'Todoist',
  category: 'productivity',
  description: 'See, add and complete Todoist tasks.',
  docsUrl: 'https://app.todoist.com/app/settings/integrations/developer',
  authFields: [{ key: 'token', label: 'API token', secret: true }],
  tools: [
    {
      name: 'list_tasks',
      description:
        'List active tasks, optionally with a Todoist filter such as "today", "overdue" or "#Work".',
      access: 'read',
      parameters: params({ filter: { type: 'string' }, limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const filter = optionalString(args, 'filter');
        const res = await ctx.http.request<
          { results: TodoistTask[] } | TodoistTask[]
        >(filter ? `${TODOIST_API}/tasks/filter` : `${TODOIST_API}/tasks`, {
          headers: bearer(ctx.credentials.token),
          query: { query: filter, limit: limitArg(args, 20, 100) },
        });
        const tasks = Array.isArray(res) ? res : res.results;
        return tasks.map(mapTodoist);
      },
    },
    {
      name: 'add_task',
      description:
        'Add a task. due accepts natural language like "tomorrow 9am".',
      access: 'write',
      parameters: params(
        { content: { type: 'string' }, due: { type: 'string' } },
        ['content'],
      ),
      async execute(args, ctx) {
        const task = await ctx.http.request<TodoistTask>(
          `${TODOIST_API}/tasks`,
          {
            method: 'POST',
            headers: bearer(ctx.credentials.token),
            json: {
              content: requireString(args, 'content'),
              due_string: optionalString(args, 'due'),
            },
          },
        );
        return mapTodoist(task);
      },
    },
    {
      name: 'complete_task',
      description: 'Mark a task as done.',
      access: 'write',
      parameters: params({ task_id: { type: 'string' } }, ['task_id']),
      async execute(args, ctx) {
        await ctx.http.request(
          `${TODOIST_API}/tasks/${enc(requireString(args, 'task_id'))}/close`,
          {
            method: 'POST',
            headers: bearer(ctx.credentials.token),
          },
        );
        return { completed: true };
      },
    },
  ],
});

/* ---------------------------------------------------------------- ClickUp */

const CLICKUP_API = 'https://api.clickup.com/api/v2';

export const clickupConnector = defineConnector({
  id: 'clickup',
  name: 'ClickUp',
  category: 'productivity',
  description: 'See my ClickUp tasks and create tasks.',
  docsUrl: 'https://app.clickup.com/settings/apps',
  authFields: [
    {
      key: 'token',
      label: 'Personal API token',
      secret: true,
      placeholder: 'pk_...',
    },
  ],
  tools: [
    {
      name: 'list_workspaces',
      description: 'List workspaces (teams).',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const res = await ctx.http.request<{
          teams: { id: string; name: string }[];
        }>(`${CLICKUP_API}/team`, {
          headers: { Authorization: ctx.credentials.token },
        });
        return res.teams.map((t) => ({ id: t.id, name: t.name }));
      },
    },
    {
      name: 'list_my_tasks',
      description: 'List open tasks assigned to me in a workspace.',
      access: 'read',
      parameters: params(
        { workspace_id: { type: 'string' }, limit: LIMIT_PARAM },
        ['workspace_id'],
      ),
      async execute(args, ctx) {
        const headers = { Authorization: ctx.credentials.token };
        const me = await ctx.http.request<{ user: { id: number } }>(
          `${CLICKUP_API}/user`,
          { headers },
        );
        const res = await ctx.http.request<{
          tasks: {
            id: string;
            name: string;
            url: string;
            status?: { status: string };
            due_date: string | null;
            list?: { name: string };
          }[];
        }>(
          `${CLICKUP_API}/team/${enc(requireString(args, 'workspace_id'))}/task`,
          {
            headers,
            query: { 'assignees[]': [me.user.id], include_closed: false },
          },
        );
        return res.tasks.slice(0, limitArg(args, 20, 100)).map((t) => ({
          id: t.id,
          name: t.name,
          status: t.status?.status,
          list: t.list?.name,
          due: t.due_date ? new Date(Number(t.due_date)).toISOString() : null,
          url: t.url,
        }));
      },
    },
    {
      name: 'create_task',
      description: 'Create a task in a list.',
      access: 'write',
      parameters: params(
        {
          list_id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
        },
        ['list_id', 'name'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ id: string; url: string }>(
          `${CLICKUP_API}/list/${enc(requireString(args, 'list_id'))}/task`,
          {
            method: 'POST',
            headers: { Authorization: ctx.credentials.token },
            json: {
              name: requireString(args, 'name'),
              description: optionalString(args, 'description'),
            },
          },
        );
        return { id: res.id, url: res.url };
      },
    },
  ],
});

/* --------------------------------------------------------------- Airtable */

const AIRTABLE_API = 'https://api.airtable.com/v0';

function fieldsArg(args: ToolArgs): Record<string, unknown> {
  const value = args.fields;
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      // fall through
    }
  }
  throw new ToolArgumentError(
    '"fields" must be an object of column name to value.',
  );
}

export const airtableConnector = defineConnector({
  id: 'airtable',
  name: 'Airtable',
  category: 'productivity',
  description: 'Read and add records in Airtable bases.',
  docsUrl: 'https://airtable.com/create/tokens',
  authFields: [
    {
      key: 'token',
      label: 'Personal access token',
      secret: true,
      placeholder: 'pat...',
    },
  ],
  tools: [
    {
      name: 'list_bases',
      description: 'List bases the token can access.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const res = await ctx.http.request<{
          bases: { id: string; name: string }[];
        }>(`${AIRTABLE_API}/meta/bases`, {
          headers: bearer(ctx.credentials.token),
        });
        return res.bases;
      },
    },
    {
      name: 'list_records',
      description:
        'List records of a table, optionally filtered with an Airtable formula.',
      access: 'read',
      parameters: params(
        {
          base_id: { type: 'string' },
          table: { type: 'string', description: 'Table name or id.' },
          filter_formula: { type: 'string' },
          limit: LIMIT_PARAM,
        },
        ['base_id', 'table'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          records: { id: string; fields: Record<string, unknown> }[];
        }>(
          `${AIRTABLE_API}/${enc(requireString(args, 'base_id'))}/${enc(requireString(args, 'table'))}`,
          {
            headers: bearer(ctx.credentials.token),
            query: {
              maxRecords: limitArg(args, 10, 100),
              filterByFormula: optionalString(args, 'filter_formula'),
            },
          },
        );
        return res.records;
      },
    },
    {
      name: 'create_record',
      description: 'Add a record to a table.',
      access: 'write',
      parameters: params(
        {
          base_id: { type: 'string' },
          table: { type: 'string' },
          fields: { type: 'object', description: 'Column name to value.' },
        },
        ['base_id', 'table', 'fields'],
      ),
      async execute(args, ctx) {
        return ctx.http.request<{
          id: string;
          fields: Record<string, unknown>;
        }>(
          `${AIRTABLE_API}/${enc(requireString(args, 'base_id'))}/${enc(requireString(args, 'table'))}`,
          {
            method: 'POST',
            headers: bearer(ctx.credentials.token),
            json: { fields: fieldsArg(args), typecast: true },
          },
        );
      },
    },
  ],
});

/* ------------------------------------------------------------- monday.com */

async function mondayQuery<T>(
  ctx: ToolExecutionContext,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await ctx.http.request<{
    data?: T;
    errors?: { message: string }[];
    error_message?: string;
  }>('https://api.monday.com/v2', {
    method: 'POST',
    headers: { Authorization: ctx.credentials.token },
    json: { query, variables },
  });
  if (res.errors?.length)
    throw new Error(res.errors.map((e) => e.message).join('; '));
  if (res.error_message) throw new Error(res.error_message);
  return res.data as T;
}

export const mondayConnector = defineConnector({
  id: 'monday',
  name: 'monday.com',
  category: 'productivity',
  description: 'Browse boards and items; create items.',
  docsUrl: 'https://developer.monday.com/api-reference/docs/authentication',
  authFields: [{ key: 'token', label: 'API token', secret: true }],
  tools: [
    {
      name: 'list_boards',
      description: 'List boards.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const data = await mondayQuery<{
          boards: { id: string; name: string; url: string }[];
        }>(
          ctx,
          'query($limit: Int) { boards(limit: $limit) { id name url } }',
          { limit: limitArg(args, 20, 100) },
        );
        return data.boards;
      },
    },
    {
      name: 'list_items',
      description: 'List items on a board with their column values.',
      access: 'read',
      parameters: params({ board_id: { type: 'string' }, limit: LIMIT_PARAM }, [
        'board_id',
      ]),
      async execute(args, ctx) {
        const data = await mondayQuery<{
          boards: {
            items_page: {
              items: {
                id: string;
                name: string;
                column_values: {
                  text: string | null;
                  column: { title: string };
                }[];
              }[];
            };
          }[];
        }>(
          ctx,
          'query($ids: [ID!], $limit: Int!) { boards(ids: $ids) { items_page(limit: $limit) { items { id name column_values { text column { title } } } } } }',
          {
            ids: [requireString(args, 'board_id')],
            limit: limitArg(args, 20, 100),
          },
        );
        return (data.boards[0]?.items_page.items ?? []).map((item) => ({
          id: item.id,
          name: item.name,
          columns: Object.fromEntries(
            item.column_values
              .filter((c) => c.text)
              .map((c) => [c.column.title, c.text]),
          ),
        }));
      },
    },
    {
      name: 'create_item',
      description: 'Create an item on a board.',
      access: 'write',
      parameters: params(
        { board_id: { type: 'string' }, name: { type: 'string' } },
        ['board_id', 'name'],
      ),
      async execute(args, ctx) {
        const data = await mondayQuery<{ create_item: { id: string } }>(
          ctx,
          'mutation($board: ID!, $name: String!) { create_item(board_id: $board, item_name: $name) { id } }',
          {
            board: requireString(args, 'board_id'),
            name: requireString(args, 'name'),
          },
        );
        return data.create_item;
      },
    },
  ],
});

/* --------------------------------------------------------------- Calendly */

const CALENDLY_API = 'https://api.calendly.com';

async function calendlyUser(ctx: ToolExecutionContext): Promise<string> {
  const me = await ctx.http.request<{ resource: { uri: string } }>(
    `${CALENDLY_API}/users/me`,
    {
      headers: bearer(ctx.credentials.token),
    },
  );
  return me.resource.uri;
}

export const calendlyConnector = defineConnector({
  id: 'calendly',
  name: 'Calendly',
  category: 'productivity',
  description: 'See upcoming meetings and booking links.',
  docsUrl: 'https://calendly.com/integrations/api_webhooks',
  authFields: [{ key: 'token', label: 'Personal access token', secret: true }],
  tools: [
    {
      name: 'list_upcoming_events',
      description: 'List upcoming scheduled meetings.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const user = await calendlyUser(ctx);
        const res = await ctx.http.request<{
          collection: {
            name: string;
            start_time: string;
            end_time: string;
            location?: { join_url?: string; location?: string };
          }[];
        }>(`${CALENDLY_API}/scheduled_events`, {
          headers: bearer(ctx.credentials.token),
          query: {
            user,
            status: 'active',
            min_start_time: new Date().toISOString(),
            sort: 'start_time:asc',
            count: limitArg(args, 10, 100),
          },
        });
        return res.collection.map((e) => ({
          name: e.name,
          start: e.start_time,
          end: e.end_time,
          location: e.location?.join_url ?? e.location?.location,
        }));
      },
    },
    {
      name: 'list_booking_links',
      description: 'List my event types and their booking links.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const user = await calendlyUser(ctx);
        const res = await ctx.http.request<{
          collection: {
            name: string;
            duration: number;
            scheduling_url: string;
            active: boolean;
          }[];
        }>(`${CALENDLY_API}/event_types`, {
          headers: bearer(ctx.credentials.token),
          query: { user },
        });
        return res.collection
          .filter((t) => t.active)
          .map((t) => ({
            name: t.name,
            minutes: t.duration,
            url: t.scheduling_url,
          }));
      },
    },
  ],
});

export const productivityConnectors = [
  notionConnector,
  linearConnector,
  jiraConnector,
  confluenceConnector,
  trelloConnector,
  asanaConnector,
  todoistConnector,
  clickupConnector,
  airtableConnector,
  mondayConnector,
  calendlyConnector,
];
