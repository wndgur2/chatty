import { normalizeHostUnder } from '../http/connector-http';
import type { ToolExecutionContext } from '../types/connector.types';
import {
  pathSegment,
  bearer,
  defineConnector,
  limitArg,
  LIMIT_PARAM,
  optionalNumber,
  optionalString,
  params,
  requireNumber,
  requireString,
  truncate,
} from './helpers';

const enc = pathSegment;

/* ----------------------------------------------------------------- Stripe */

const STRIPE_API = 'https://api.stripe.com/v1';
// https://docs.stripe.com/currencies#zero-decimal and #three-decimal
const STRIPE_ZERO_DECIMAL = new Set(
  'bif clp djf gnf jpy kmf krw mga pyg rwf ugx vnd vuv xaf xof xpf'.split(' '),
);
const STRIPE_THREE_DECIMAL = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);
export const money = (amount: number, currency: string) => {
  const code = currency.toLowerCase();
  const digits = STRIPE_ZERO_DECIMAL.has(code)
    ? 0
    : STRIPE_THREE_DECIMAL.has(code)
      ? 3
      : 2;
  return `${(amount / 10 ** digits).toFixed(digits)} ${currency.toUpperCase()}`;
};

export const stripeConnector = defineConnector({
  id: 'stripe',
  name: 'Stripe',
  category: 'business',
  description:
    'Read balance, recent payments, customers and invoices (read-only).',
  docsUrl: 'https://dashboard.stripe.com/apikeys',
  authFields: [
    {
      key: 'api_key',
      label: 'Restricted API key',
      secret: true,
      placeholder: 'rk_live_...',
      helpText: 'Use a restricted key with read access only.',
    },
  ],
  tools: [
    {
      name: 'get_balance',
      description: 'Current available and pending balance.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const res = await ctx.http.request<{
          available: { amount: number; currency: string }[];
          pending: { amount: number; currency: string }[];
        }>(`${STRIPE_API}/balance`, {
          headers: bearer(ctx.credentials.api_key),
        });
        return {
          available: res.available.map((b) => money(b.amount, b.currency)),
          pending: res.pending.map((b) => money(b.amount, b.currency)),
        };
      },
    },
    {
      name: 'list_payments',
      description: 'Most recent payments.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: {
            id: string;
            amount: number;
            currency: string;
            status: string;
            created: number;
            description: string | null;
            receipt_email: string | null;
          }[];
        }>(`${STRIPE_API}/payment_intents`, {
          headers: bearer(ctx.credentials.api_key),
          query: { limit: limitArg(args, 10, 100) },
        });
        return res.data.map((p) => ({
          id: p.id,
          amount: money(p.amount, p.currency),
          status: p.status,
          description: p.description,
          email: p.receipt_email,
          createdAt: new Date(p.created * 1000).toISOString(),
        }));
      },
    },
    {
      name: 'find_customer',
      description: 'Find customers by exact email.',
      access: 'read',
      parameters: params({ email: { type: 'string' } }, ['email']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: {
            id: string;
            name: string | null;
            email: string;
            created: number;
            currency: string | null;
          }[];
        }>(`${STRIPE_API}/customers`, {
          headers: bearer(ctx.credentials.api_key),
          query: { email: requireString(args, 'email'), limit: 10 },
        });
        return res.data.map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          createdAt: new Date(c.created * 1000).toISOString(),
        }));
      },
    },
    {
      name: 'list_invoices',
      description:
        'Recent invoices, optionally by status (draft, open, paid, uncollectible, void).',
      access: 'read',
      parameters: params({
        status: {
          type: 'string',
          enum: ['draft', 'open', 'paid', 'uncollectible', 'void'],
        },
        limit: LIMIT_PARAM,
      }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: {
            number: string | null;
            status: string;
            amount_due: number;
            currency: string;
            customer_email: string | null;
            due_date: number | null;
            hosted_invoice_url: string | null;
          }[];
        }>(`${STRIPE_API}/invoices`, {
          headers: bearer(ctx.credentials.api_key),
          query: {
            status: optionalString(args, 'status'),
            limit: limitArg(args, 10, 100),
          },
        });
        return res.data.map((i) => ({
          number: i.number,
          status: i.status,
          amountDue: money(i.amount_due, i.currency),
          customer: i.customer_email,
          dueDate: i.due_date
            ? new Date(i.due_date * 1000).toISOString()
            : null,
          url: i.hosted_invoice_url,
        }));
      },
    },
  ],
});

/* ---------------------------------------------------------------- Shopify */

async function shopifyQuery<T>(
  ctx: ToolExecutionContext,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const shop = normalizeHostUnder(
    ctx.credentials.shop,
    '.myshopify.com',
    'shop domain',
  );
  const res = await ctx.http.request<{
    data?: T;
    errors?: { message: string }[] | string;
  }>(`https://${shop}/admin/api/2026-01/graphql.json`, {
    method: 'POST',
    headers: { 'X-Shopify-Access-Token': ctx.credentials.access_token },
    followRedirects: false,
    json: { query, variables },
  });
  if (res.errors) {
    throw new Error(
      typeof res.errors === 'string'
        ? res.errors
        : res.errors.map((e) => e.message).join('; '),
    );
  }
  return res.data as T;
}

export const shopifyConnector = defineConnector({
  id: 'shopify',
  name: 'Shopify',
  category: 'business',
  description: 'Look up recent orders and products in a store (read-only).',
  docsUrl: 'https://help.shopify.com/en/manual/apps/app-types/custom-apps',
  authFields: [
    {
      key: 'shop',
      label: 'Shop domain',
      secret: false,
      placeholder: 'your-store.myshopify.com',
    },
    {
      key: 'access_token',
      label: 'Admin API access token',
      secret: true,
      placeholder: 'shpat_...',
      helpText: 'Scopes: read_orders, read_products.',
    },
  ],
  tools: [
    {
      name: 'list_orders',
      description:
        'Recent orders, newest first. query uses Shopify search syntax, e.g. "financial_status:paid".',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const data = await shopifyQuery<{
          orders: {
            nodes: {
              name: string;
              createdAt: string;
              displayFinancialStatus: string | null;
              displayFulfillmentStatus: string;
              totalPriceSet: {
                shopMoney: { amount: string; currencyCode: string };
              };
              customer: { displayName: string } | null;
            }[];
          };
        }>(
          ctx,
          `query($first: Int!, $query: String) { orders(first: $first, sortKey: CREATED_AT, reverse: true, query: $query) { nodes { name createdAt displayFinancialStatus displayFulfillmentStatus totalPriceSet { shopMoney { amount currencyCode } } customer { displayName } } } }`,
          {
            first: limitArg(args, 10, 50),
            query: optionalString(args, 'query') ?? null,
          },
        );
        return data.orders.nodes.map((o) => ({
          order: o.name,
          createdAt: o.createdAt,
          total: `${o.totalPriceSet.shopMoney.amount} ${o.totalPriceSet.shopMoney.currencyCode}`,
          payment: o.displayFinancialStatus,
          fulfillment: o.displayFulfillmentStatus,
          customer: o.customer?.displayName,
        }));
      },
    },
    {
      name: 'search_products',
      description: 'Search products by title or Shopify search syntax.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const data = await shopifyQuery<{
          products: {
            nodes: {
              title: string;
              status: string;
              totalInventory: number | null;
              onlineStoreUrl: string | null;
            }[];
          };
        }>(
          ctx,
          'query($first: Int!, $query: String) { products(first: $first, query: $query) { nodes { title status totalInventory onlineStoreUrl } } }',
          {
            first: limitArg(args, 10, 50),
            query: optionalString(args, 'query') ?? null,
          },
        );
        return data.products.nodes;
      },
    },
  ],
});

/* ---------------------------------------------------------------- HubSpot */

const HUBSPOT_API = 'https://api.hubapi.com';

export const hubspotConnector = defineConnector({
  id: 'hubspot',
  name: 'HubSpot',
  category: 'business',
  description: 'Search and add CRM contacts; list deals.',
  docsUrl:
    'https://developers.hubspot.com/docs/guides/apps/private-apps/overview',
  authFields: [
    {
      key: 'token',
      label: 'Private app access token',
      secret: true,
      placeholder: 'pat-...',
    },
  ],
  tools: [
    {
      name: 'search_contacts',
      description: 'Search contacts by name, email or company.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          results: { id: string; properties: Record<string, string | null> }[];
        }>(`${HUBSPOT_API}/crm/v3/objects/contacts/search`, {
          method: 'POST',
          headers: bearer(ctx.credentials.token),
          json: {
            query: requireString(args, 'query'),
            limit: limitArg(args, 10, 100),
            properties: [
              'firstname',
              'lastname',
              'email',
              'company',
              'phone',
              'lifecyclestage',
            ],
          },
        });
        return res.results.map((c) => ({ id: c.id, ...c.properties }));
      },
    },
    {
      name: 'create_contact',
      description: 'Add a contact.',
      access: 'write',
      parameters: params(
        {
          email: { type: 'string' },
          firstname: { type: 'string' },
          lastname: { type: 'string' },
          company: { type: 'string' },
        },
        ['email'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ id: string }>(
          `${HUBSPOT_API}/crm/v3/objects/contacts`,
          {
            method: 'POST',
            headers: bearer(ctx.credentials.token),
            json: {
              properties: {
                email: requireString(args, 'email'),
                firstname: optionalString(args, 'firstname'),
                lastname: optionalString(args, 'lastname'),
                company: optionalString(args, 'company'),
              },
            },
          },
        );
        return { id: res.id };
      },
    },
    {
      name: 'list_deals',
      description: 'List deals with amount, stage and close date.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          results: { id: string; properties: Record<string, string | null> }[];
        }>(`${HUBSPOT_API}/crm/v3/objects/deals`, {
          headers: bearer(ctx.credentials.token),
          query: {
            limit: limitArg(args, 10, 100),
            properties: 'dealname,amount,dealstage,closedate',
          },
        });
        return res.results.map((d) => ({ id: d.id, ...d.properties }));
      },
    },
  ],
});

/* ---------------------------------------------------------------- Zendesk */

function zendesk(ctx: ToolExecutionContext) {
  const host = normalizeHostUnder(
    ctx.credentials.subdomain,
    '.zendesk.com',
    'Zendesk subdomain',
  );
  return {
    base: `https://${host}/api/v2`,
    basicAuth: [
      `${ctx.credentials.email}/token`,
      ctx.credentials.api_token,
    ] as [string, string],
  };
}

type ZendeskTicket = {
  id: number;
  subject: string;
  status: string;
  priority: string | null;
  updated_at: string;
  description?: string;
};

export const zendeskConnector = defineConnector({
  id: 'zendesk',
  name: 'Zendesk',
  category: 'business',
  description: 'Search support tickets, read them and add internal notes.',
  docsUrl: 'https://support.zendesk.com/hc/en-us/articles/4408889192858',
  authFields: [
    {
      key: 'subdomain',
      label: 'Subdomain',
      secret: false,
      placeholder: 'your-company',
    },
    { key: 'email', label: 'Agent email', secret: false },
    { key: 'api_token', label: 'API token', secret: true },
  ],
  tools: [
    {
      name: 'search_tickets',
      description: 'Search tickets, e.g. "status:open refund".',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const { base, basicAuth } = zendesk(ctx);
        const res = await ctx.http.request<{ results: ZendeskTicket[] }>(
          `${base}/search.json`,
          {
            basicAuth,
            followRedirects: false,
            query: {
              query: `type:ticket ${requireString(args, 'query')}`,
              per_page: limitArg(args, 10, 100),
            },
          },
        );
        return res.results.map((t) => ({
          id: t.id,
          subject: t.subject,
          status: t.status,
          priority: t.priority,
          updatedAt: t.updated_at,
        }));
      },
    },
    {
      name: 'get_ticket',
      description: 'Read a ticket and its description.',
      access: 'read',
      parameters: params({ ticket_id: { type: 'integer' } }, ['ticket_id']),
      async execute(args, ctx) {
        const { base, basicAuth } = zendesk(ctx);
        const res = await ctx.http.request<{ ticket: ZendeskTicket }>(
          `${base}/tickets/${requireNumber(args, 'ticket_id')}.json`,
          { basicAuth, followRedirects: false },
        );
        return {
          ...res.ticket,
          description: truncate(res.ticket.description, 3000),
        };
      },
    },
    {
      name: 'add_internal_note',
      description:
        'Add a private internal note to a ticket (not visible to the customer).',
      access: 'write',
      parameters: params(
        { ticket_id: { type: 'integer' }, note: { type: 'string' } },
        ['ticket_id', 'note'],
      ),
      async execute(args, ctx) {
        const { base, basicAuth } = zendesk(ctx);
        await ctx.http.request(
          `${base}/tickets/${requireNumber(args, 'ticket_id')}.json`,
          {
            method: 'PUT',
            basicAuth,
            followRedirects: false,
            json: {
              ticket: {
                comment: { body: requireString(args, 'note'), public: false },
              },
            },
          },
        );
        return { added: true };
      },
    },
  ],
});

/* --------------------------------------------------------------- Intercom */

const INTERCOM_API = 'https://api.intercom.io';
const intercomHeaders = (ctx: ToolExecutionContext) => ({
  ...bearer(ctx.credentials.token),
  'Intercom-Version': '2.11',
});

export const intercomConnector = defineConnector({
  id: 'intercom',
  name: 'Intercom',
  category: 'business',
  description: 'See recent conversations and look up contacts.',
  docsUrl:
    'https://developers.intercom.com/docs/build-an-integration/learn-more/authentication',
  authFields: [{ key: 'token', label: 'Access token', secret: true }],
  tools: [
    {
      name: 'list_conversations',
      description: 'Most recently updated conversations.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          conversations: {
            id: string;
            title: string | null;
            state: string;
            updated_at: number;
            source?: {
              body?: string;
              author?: { name?: string; email?: string };
            };
          }[];
        }>(`${INTERCOM_API}/conversations`, {
          headers: intercomHeaders(ctx),
          query: { per_page: limitArg(args, 10, 50) },
        });
        return res.conversations.map((c) => ({
          id: c.id,
          title: c.title,
          state: c.state,
          from: c.source?.author?.name ?? c.source?.author?.email,
          preview: truncate(
            (c.source?.body ?? '').replace(/<[^>]+>/g, ''),
            300,
          ),
          updatedAt: new Date(c.updated_at * 1000).toISOString(),
        }));
      },
    },
    {
      name: 'find_contact',
      description: 'Find contacts whose email contains the text.',
      access: 'read',
      parameters: params({ email: { type: 'string' } }, ['email']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: {
            id: string;
            name: string | null;
            email: string;
            role: string;
            last_seen_at: number | null;
          }[];
        }>(`${INTERCOM_API}/contacts/search`, {
          method: 'POST',
          headers: intercomHeaders(ctx),
          json: {
            query: {
              field: 'email',
              operator: '~',
              value: requireString(args, 'email'),
            },
          },
        });
        return res.data.slice(0, 10).map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          role: c.role,
          lastSeenAt: c.last_seen_at
            ? new Date(c.last_seen_at * 1000).toISOString()
            : null,
        }));
      },
    },
  ],
});

/* -------------------------------------------------------------- Mailchimp */

function mailchimp(ctx: ToolExecutionContext) {
  const key = ctx.credentials.api_key ?? '';
  // Signed-in connections store the data center separately; API keys end with it.
  const dc = ctx.credentials.dc || (key.split('-').pop() ?? '');
  if (!/^[a-z]+\d+$/.test(dc))
    throw new Error(
      'Mailchimp API key must end with the data center, e.g. -us21.',
    );
  return {
    base: `https://${dc}.api.mailchimp.com/3.0`,
    basicAuth: ['chatty', key] as [string, string],
  };
}

export const mailchimpConnector = defineConnector({
  id: 'mailchimp',
  name: 'Mailchimp',
  category: 'business',
  description: 'See audiences and campaign results; add subscribers.',
  docsUrl: 'https://mailchimp.com/help/about-api-keys/',
  authFields: [
    { key: 'api_key', label: 'API key', secret: true, placeholder: '...-us21' },
  ],
  tools: [
    {
      name: 'list_audiences',
      description: 'List audiences with member counts.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const { base, basicAuth } = mailchimp(ctx);
        const res = await ctx.http.request<{
          lists: {
            id: string;
            name: string;
            stats: { member_count: number; open_rate: number };
          }[];
        }>(`${base}/lists`, {
          basicAuth,
          query: {
            count: 50,
            fields:
              'lists.id,lists.name,lists.stats.member_count,lists.stats.open_rate',
          },
        });
        return res.lists.map((l) => ({
          id: l.id,
          name: l.name,
          members: l.stats.member_count,
          openRate: l.stats.open_rate,
        }));
      },
    },
    {
      name: 'list_campaigns',
      description: 'Recently sent campaigns with open and click rates.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const { base, basicAuth } = mailchimp(ctx);
        const res = await ctx.http.request<{
          campaigns: {
            id: string;
            settings: { subject_line: string; title: string };
            send_time: string;
            emails_sent: number;
            report_summary?: { open_rate: number; click_rate: number };
          }[];
        }>(`${base}/campaigns`, {
          basicAuth,
          query: {
            count: limitArg(args, 10, 50),
            status: 'sent',
            sort_field: 'send_time',
            sort_dir: 'DESC',
          },
        });
        return res.campaigns.map((c) => ({
          id: c.id,
          title: c.settings.title,
          subject: c.settings.subject_line,
          sentAt: c.send_time,
          emailsSent: c.emails_sent,
          openRate: c.report_summary?.open_rate,
          clickRate: c.report_summary?.click_rate,
        }));
      },
    },
    {
      name: 'add_subscriber',
      description: 'Add an email to an audience as subscribed.',
      access: 'write',
      parameters: params(
        { audience_id: { type: 'string' }, email: { type: 'string' } },
        ['audience_id', 'email'],
      ),
      async execute(args, ctx) {
        const { base, basicAuth } = mailchimp(ctx);
        const res = await ctx.http.request<{ id: string; status: string }>(
          `${base}/lists/${enc(requireString(args, 'audience_id'))}/members`,
          {
            method: 'POST',
            basicAuth,
            json: {
              email_address: requireString(args, 'email'),
              status: 'subscribed',
            },
          },
        );
        return { id: res.id, status: res.status };
      },
    },
  ],
});

/* -------------------------------------------------------------- Pipedrive */

const PIPEDRIVE_API = 'https://api.pipedrive.com/v1';

/** API keys go in the query; signed-in tokens use the company's own domain. */
function pipedrive(ctx: ToolExecutionContext) {
  if (ctx.credentials.__auth === 'oauth') {
    const domain = new URL(ctx.credentials.api_domain ?? '');
    if (
      domain.protocol !== 'https:' ||
      !domain.hostname.endsWith('.pipedrive.com')
    )
      throw new Error('Pipedrive sign-in has an unexpected domain.');
    return {
      base: `${domain.origin}/api/v1`,
      query: {} as Record<string, string>,
      headers: bearer(ctx.credentials.api_token),
    };
  }
  return {
    base: PIPEDRIVE_API,
    query: { api_token: ctx.credentials.api_token },
    headers: {} as Record<string, string>,
  };
}

export const pipedriveConnector = defineConnector({
  id: 'pipedrive',
  name: 'Pipedrive',
  category: 'business',
  description: 'See open deals, find people and add deals.',
  docsUrl: 'https://pipedrive.readme.io/docs/how-to-find-the-api-token',
  authFields: [{ key: 'api_token', label: 'API token', secret: true }],
  tools: [
    {
      name: 'list_open_deals',
      description: 'List open deals.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data:
            | {
                id: number;
                title: string;
                value: number;
                currency: string;
                stage_id: number;
                person_name: string | null;
                org_name: string | null;
                expected_close_date: string | null;
              }[]
            | null;
        }>(`${pipedrive(ctx).base}/deals`, {
          headers: pipedrive(ctx).headers,
          query: {
            ...pipedrive(ctx).query,
            status: 'open',
            limit: limitArg(args, 10, 100),
          },
        });
        return (res.data ?? []).map((d) => ({
          id: d.id,
          title: d.title,
          value: `${d.value} ${d.currency}`,
          person: d.person_name,
          organization: d.org_name,
          expectedClose: d.expected_close_date,
        }));
      },
    },
    {
      name: 'search_people',
      description: 'Find people by name, email or phone.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          data: {
            items: {
              item: {
                id: number;
                name: string;
                emails?: string[];
                phones?: string[];
                organization?: { name: string } | null;
              };
            }[];
          };
        }>(`${pipedrive(ctx).base}/persons/search`, {
          headers: pipedrive(ctx).headers,
          query: {
            ...pipedrive(ctx).query,
            term: requireString(args, 'query'),
            limit: limitArg(args, 10, 50),
          },
        });
        return res.data.items.map(({ item }) => ({
          id: item.id,
          name: item.name,
          emails: item.emails,
          phones: item.phones,
          organization: item.organization?.name,
        }));
      },
    },
    {
      name: 'create_deal',
      description: 'Add a deal.',
      access: 'write',
      parameters: params(
        {
          title: { type: 'string' },
          value: { type: 'number' },
          currency: { type: 'string', description: 'e.g. USD, KRW' },
        },
        ['title'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ data: { id: number } }>(
          `${pipedrive(ctx).base}/deals`,
          {
            method: 'POST',
            headers: pipedrive(ctx).headers,
            query: pipedrive(ctx).query,
            json: {
              title: requireString(args, 'title'),
              value: optionalNumber(args, 'value'),
              currency: optionalString(args, 'currency'),
            },
          },
        );
        return { id: res.data.id };
      },
    },
  ],
});

export const businessConnectors = [
  stripeConnector,
  shopifyConnector,
  hubspotConnector,
  zendeskConnector,
  intercomConnector,
  mailchimpConnector,
  pipedriveConnector,
];
