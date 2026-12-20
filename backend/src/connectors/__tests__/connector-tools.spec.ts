import { CONNECTOR_CATALOG } from '../catalog';
import type {
  ConnectorHttp,
  ConnectorRequestOptions,
} from '../http/connector-http';
import type { ToolArgs } from '../types/connector.types';

/**
 * One representative call per connector against a fake HTTP client: checks the
 * endpoint, that credentials are sent, and that a realistic response maps
 * without throwing. Live calls are not made here.
 */
type Case = {
  connector: string;
  tool: string;
  args: ToolArgs;
  credentials?: Record<string, string>;
  responses: unknown[];
  url: string;
  auth: (opts: ConnectorRequestOptions, url: string) => boolean;
  expectResult?: (result: unknown) => void;
};

const header = (name: string, value: string) => (o: ConnectorRequestOptions) =>
  o.headers?.[name] === value;
const bearerAuth = (token: string) =>
  header('Authorization', `Bearer ${token}`);
const none = () => true;

const CASES: Case[] = [
  // search & knowledge
  {
    connector: 'brave_search',
    tool: 'web_search',
    args: { query: 'nestjs' },
    credentials: { api_key: 'k' },
    responses: [
      {
        web: {
          results: [{ title: 'T', url: 'https://x', description: '<b>d</b>' }],
        },
      },
    ],
    url: 'https://api.search.brave.com/res/v1/web/search',
    auth: header('X-Subscription-Token', 'k'),
    expectResult: (r) =>
      expect(r).toEqual([
        { title: 'T', url: 'https://x', snippet: 'd', age: undefined },
      ]),
  },
  {
    connector: 'tavily',
    tool: 'search',
    args: { query: 'q' },
    credentials: { api_key: 'tvly-1' },
    responses: [
      {
        answer: 'A',
        results: [{ title: 'T', url: 'https://x', content: 'c' }],
      },
    ],
    url: 'https://api.tavily.com/search',
    auth: bearerAuth('tvly-1'),
  },
  {
    connector: 'naver_search',
    tool: 'search',
    args: { query: '맛집', type: 'blog' },
    credentials: { client_id: 'id', client_secret: 'sec' },
    responses: [
      {
        items: [
          { title: '<b>맛집</b>', link: 'https://blog', description: 'd' },
        ],
      },
    ],
    url: 'https://openapi.naver.com/v1/search/blog.json',
    auth: header('X-Naver-Client-Secret', 'sec'),
    expectResult: (r) =>
      expect((r as { title: string }[])[0].title).toBe('맛집'),
  },
  {
    connector: 'kakao',
    tool: 'search_places',
    args: { query: '강남역 카페' },
    credentials: { rest_api_key: 'rk' },
    responses: [
      {
        documents: [
          {
            place_name: 'P',
            category_name: 'c',
            road_address_name: 'r',
            address_name: 'a',
            phone: '',
            place_url: 'u',
          },
        ],
      },
    ],
    url: 'https://dapi.kakao.com/v2/local/search/keyword.json',
    auth: header('Authorization', 'KakaoAK rk'),
  },
  {
    connector: 'youtube',
    tool: 'search_videos',
    args: { query: 'lofi' },
    credentials: { api_key: 'AIza1' },
    responses: [
      {
        items: [
          {
            id: { videoId: 'v1' },
            snippet: {
              title: 'T',
              channelTitle: 'C',
              publishedAt: 'p',
              description: '',
            },
          },
        ],
      },
    ],
    url: 'https://www.googleapis.com/youtube/v3/search',
    auth: (o) => o.query?.key === 'AIza1',
    expectResult: (r) =>
      expect((r as { url: string }[])[0].url).toBe(
        'https://www.youtube.com/watch?v=v1',
      ),
  },
  {
    connector: 'newsapi',
    tool: 'top_headlines',
    args: { country: 'kr' },
    credentials: { api_key: 'n' },
    responses: [
      {
        articles: [
          {
            title: 'T',
            url: 'u',
            source: { name: 'S' },
            publishedAt: 'p',
            description: null,
          },
        ],
      },
    ],
    url: 'https://newsapi.org/v2/top-headlines',
    auth: header('X-Api-Key', 'n'),
  },
  {
    // Korean text searches the Korean wiki and returns the top summary.
    connector: 'wikipedia',
    tool: 'search',
    args: { query: '코모도 왕 도마뱀' },
    responses: [
      {
        query: {
          search: [{ title: '코모도왕도마뱀', snippet: '<b>왕도마뱀</b>' }],
        },
      },
      { title: '코모도왕도마뱀', extract: '가장 큰 도마뱀이다.' },
    ],
    url: 'https://ko.wikipedia.org/w/api.php',
    auth: none,
    expectResult: (r) =>
      expect(r).toMatchObject({
        language: 'ko',
        top: { title: '코모도왕도마뱀', summary: '가장 큰 도마뱀이다.' },
        others: [],
      }),
  },
  {
    // Nothing on the asked wiki: falls back to the English one.
    connector: 'wikipedia',
    tool: 'search',
    args: { query: 'Komodo dragon', language: 'ko' },
    responses: [
      { query: { search: [] } },
      { query: { search: [{ title: 'Komodo dragon', snippet: 'lizard' }] } },
      { title: 'Komodo dragon', extract: 'Largest lizard.' },
    ],
    url: 'https://ko.wikipedia.org/w/api.php',
    auth: none,
    expectResult: (r) =>
      expect(r).toMatchObject({
        language: 'en',
        top: { title: 'Komodo dragon', summary: 'Largest lizard.' },
      }),
  },
  {
    connector: 'wikipedia',
    tool: 'get_summary',
    args: { title: 'Seoul', language: 'ko' },
    responses: [
      {
        title: 'Seoul',
        extract: 'Capital',
        content_urls: {
          desktop: { page: 'https://ko.wikipedia.org/wiki/Seoul' },
        },
      },
    ],
    url: 'https://ko.wikipedia.org/api/rest_v1/page/summary/Seoul',
    auth: none,
  },
  {
    connector: 'hacker_news',
    tool: 'front_page',
    args: {},
    responses: [
      {
        hits: [
          {
            title: 'T',
            url: null,
            points: 1,
            num_comments: 2,
            author: 'a',
            created_at: 'c',
            objectID: '42',
          },
        ],
      },
    ],
    url: 'https://hn.algolia.com/api/v1/search',
    auth: none,
    expectResult: (r) =>
      expect((r as { url: string }[])[0].url).toBe(
        'https://news.ycombinator.com/item?id=42',
      ),
  },
  {
    connector: 'reddit',
    tool: 'hot_posts',
    args: { subreddit: 'r/korea' },
    credentials: { client_id: 'c', client_secret: 's' },
    responses: [
      { access_token: 'tok' },
      {
        data: {
          children: [
            {
              data: {
                title: 'T',
                subreddit: 'korea',
                score: 1,
                num_comments: 0,
                permalink: '/r/x',
                url: 'u',
                created_utc: 0,
              },
            },
          ],
        },
      },
    ],
    url: 'https://www.reddit.com/api/v1/access_token',
    auth: (o) => o.basicAuth?.[0] === 'c',
  },
  // productivity
  {
    connector: 'notion',
    tool: 'search',
    args: { query: 'roadmap' },
    credentials: { token: 'ntn' },
    responses: [
      {
        results: [
          {
            object: 'page',
            id: 'p',
            url: 'u',
            last_edited_time: 't',
            properties: {
              Name: { type: 'title', title: [{ plain_text: 'Roadmap' }] },
            },
          },
        ],
      },
    ],
    url: 'https://api.notion.com/v1/search',
    auth: (o) =>
      o.headers?.Authorization === 'Bearer ntn' &&
      o.headers['Notion-Version'] === '2022-06-28',
    expectResult: (r) =>
      expect((r as { title: string }[])[0].title).toBe('Roadmap'),
  },
  {
    connector: 'linear',
    tool: 'list_my_issues',
    args: {},
    credentials: { api_key: 'lin_api_1' },
    responses: [
      {
        data: {
          viewer: {
            assignedIssues: {
              nodes: [{ identifier: 'ENG-1', title: 'T', url: 'u' }],
            },
          },
        },
      },
    ],
    url: 'https://api.linear.app/graphql',
    auth: header('Authorization', 'lin_api_1'),
  },
  {
    connector: 'jira',
    tool: 'search_issues',
    args: { jql: 'assignee = currentUser()' },
    credentials: { site: 'acme', email: 'me@acme.com', api_token: 't' },
    responses: [
      {
        issues: [
          { key: 'P-1', fields: { summary: 'S', status: { name: 'To Do' } } },
        ],
      },
    ],
    url: 'https://acme.atlassian.net/rest/api/3/search/jql',
    auth: (o) => o.basicAuth?.[1] === 't' && o.followRedirects === false,
    expectResult: (r) =>
      expect((r as { url: string }[])[0].url).toBe(
        'https://acme.atlassian.net/browse/P-1',
      ),
  },
  {
    connector: 'confluence',
    tool: 'search',
    args: { query: 'on "call"' },
    credentials: { site: 'acme.atlassian.net', email: 'e', api_token: 't' },
    responses: [
      {
        results: [
          {
            content: { id: '1', title: 'On-call', type: 'page' },
            excerpt: 'x',
            url: '/spaces/X/pages/1',
          },
        ],
      },
    ],
    url: 'https://acme.atlassian.net/wiki/rest/api/search',
    auth: (o) =>
      o.basicAuth?.[0] === 'e' && !String(o.query?.cql).includes('"call"'),
  },
  {
    connector: 'trello',
    tool: 'list_boards',
    args: {},
    credentials: { api_key: 'k', token: 't' },
    responses: [[{ id: 'b', name: 'B', url: 'u' }]],
    url: 'https://api.trello.com/1/members/me/boards',
    auth: (o) => o.query?.key === 'k' && o.query?.token === 't',
  },
  {
    connector: 'asana',
    tool: 'list_workspaces',
    args: {},
    credentials: { token: 'a' },
    responses: [{ data: [{ gid: '1', name: 'W' }] }],
    url: 'https://app.asana.com/api/1.0/workspaces',
    auth: bearerAuth('a'),
  },
  {
    connector: 'todoist',
    tool: 'list_tasks',
    args: { filter: 'today' },
    credentials: { token: 't' },
    responses: [
      {
        results: [
          {
            id: '1',
            content: 'Buy milk',
            due: { string: 'today' },
            priority: 1,
          },
        ],
      },
    ],
    url: 'https://api.todoist.com/api/v1/tasks/filter',
    auth: bearerAuth('t'),
    expectResult: (r) =>
      expect(r).toEqual([
        { id: '1', content: 'Buy milk', due: 'today', priority: 1 },
      ]),
  },
  {
    connector: 'clickup',
    tool: 'list_my_tasks',
    args: { workspace_id: '9' },
    credentials: { token: 'pk_1' },
    responses: [
      { user: { id: 5 } },
      {
        tasks: [
          {
            id: 't',
            name: 'N',
            url: 'u',
            status: { status: 'open' },
            due_date: null,
          },
        ],
      },
    ],
    url: 'https://api.clickup.com/api/v2/user',
    auth: header('Authorization', 'pk_1'),
  },
  {
    connector: 'airtable',
    tool: 'create_record',
    args: {
      base_id: 'app1',
      table: 'Reading list',
      fields: '{"Title":"Dune"}',
    },
    credentials: { token: 'pat1' },
    responses: [{ id: 'rec1', fields: { Title: 'Dune' } }],
    url: 'https://api.airtable.com/v0/app1/Reading%20list',
    auth: bearerAuth('pat1'),
  },
  {
    connector: 'monday',
    tool: 'list_boards',
    args: {},
    credentials: { token: 'm' },
    responses: [{ data: { boards: [{ id: '1', name: 'B', url: 'u' }] } }],
    url: 'https://api.monday.com/v2',
    auth: header('Authorization', 'm'),
  },
  {
    connector: 'calendly',
    tool: 'list_upcoming_events',
    args: {},
    credentials: { token: 'c' },
    responses: [
      { resource: { uri: 'https://api.calendly.com/users/U' } },
      { collection: [{ name: '30 min', start_time: 's', end_time: 'e' }] },
    ],
    url: 'https://api.calendly.com/users/me',
    auth: bearerAuth('c'),
  },
  // developer
  {
    connector: 'github',
    tool: 'search_issues',
    args: { query: 'is:open' },
    credentials: { token: 'ghp' },
    responses: [
      {
        items: [
          {
            number: 1,
            title: 'T',
            html_url: 'u',
            state: 'open',
            updated_at: 'x',
            repository_url: 'https://api.github.com/repos/o/r',
            pull_request: {},
          },
        ],
      },
    ],
    url: 'https://api.github.com/search/issues',
    auth: bearerAuth('ghp'),
    expectResult: (r) =>
      expect((r as { repository: string; kind: string }[])[0]).toMatchObject({
        repository: 'o/r',
        kind: 'pull_request',
      }),
  },
  {
    connector: 'gitlab',
    tool: 'list_my_issues',
    args: {},
    credentials: { token: 'glpat' },
    responses: [
      [{ iid: 1, title: 'T', web_url: 'u', state: 'opened', updated_at: 'x' }],
    ],
    url: 'https://gitlab.com/api/v4/issues',
    auth: header('PRIVATE-TOKEN', 'glpat'),
  },
  {
    connector: 'sentry',
    tool: 'list_issues',
    args: {},
    credentials: { token: 's', organization: 'acme', region: 'de' },
    responses: [
      [
        {
          shortId: 'A-1',
          title: 'T',
          culprit: 'c',
          permalink: 'p',
          count: '3',
          userCount: 1,
          lastSeen: 'l',
          level: 'error',
        },
      ],
    ],
    url: 'https://de.sentry.io/api/0/organizations/acme/issues/',
    auth: bearerAuth('s'),
  },
  {
    connector: 'vercel',
    tool: 'list_deployments',
    args: {},
    credentials: { token: 'v', team_id: 'team_1' },
    responses: [
      {
        deployments: [
          {
            uid: 'd',
            name: 'app',
            url: 'app.vercel.app',
            state: 'READY',
            target: 'production',
            created: 0,
          },
        ],
      },
    ],
    url: 'https://api.vercel.com/v6/deployments',
    auth: (o) =>
      o.headers?.Authorization === 'Bearer v' && o.query?.teamId === 'team_1',
  },
  {
    connector: 'cloudflare',
    tool: 'list_zones',
    args: {},
    credentials: { token: 'cf' },
    responses: [
      { result: [{ id: 'z', name: 'example.com', status: 'active' }] },
    ],
    url: 'https://api.cloudflare.com/client/v4/zones',
    auth: bearerAuth('cf'),
  },
  {
    connector: 'pagerduty',
    tool: 'list_incidents',
    args: {},
    credentials: { token: 'pd' },
    responses: [
      {
        incidents: [
          {
            incident_number: 1,
            title: 'T',
            status: 'triggered',
            urgency: 'high',
            html_url: 'u',
            created_at: 'c',
          },
        ],
      },
    ],
    url: 'https://api.pagerduty.com/incidents',
    auth: header('Authorization', 'Token token=pd'),
  },
  // communication
  {
    connector: 'slack',
    tool: 'post_message',
    args: { channel_id: 'C1', text: 'hi' },
    credentials: { token: 'xoxb' },
    responses: [{ ok: true, ts: '1.2', channel: 'C1' }],
    url: 'https://slack.com/api/chat.postMessage',
    auth: (o) =>
      o.headers?.Authorization === 'Bearer xoxb' && o.method === 'POST',
  },
  {
    connector: 'discord',
    tool: 'send_message',
    args: { channel_id: '1', text: 'hi' },
    credentials: { token: 'd' },
    responses: [{ id: 'm' }],
    url: 'https://discord.com/api/v10/channels/1/messages',
    auth: header('Authorization', 'Bot d'),
  },
  {
    connector: 'telegram',
    tool: 'send_message',
    args: { text: 'hi' },
    credentials: { bot_token: '123:ABC', default_chat_id: '42' },
    responses: [{ ok: true, result: { message_id: 7 } }],
    url: 'https://api.telegram.org/bot123:ABC/sendMessage',
    auth: (o) => (o.json as { chat_id: string }).chat_id === '42',
  },
  {
    connector: 'twilio',
    tool: 'send_sms',
    args: { to: '+821012345678', body: 'hi' },
    credentials: { account_sid: 'AC1', auth_token: 't', from_number: '+1555' },
    responses: [{ sid: 'SM1', status: 'queued' }],
    url: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json',
    auth: (o) => o.basicAuth?.[1] === 't' && o.form?.From === '+1555',
  },
  {
    connector: 'sendgrid',
    tool: 'send_email',
    args: { to: 'a@b.com', subject: 's', text: 't' },
    credentials: { api_key: 'SG.1', from_email: 'me@x.com' },
    responses: [undefined],
    url: 'https://api.sendgrid.com/v3/mail/send',
    auth: bearerAuth('SG.1'),
  },
  // business
  {
    connector: 'stripe',
    tool: 'get_balance',
    args: {},
    credentials: { api_key: 'rk_1' },
    responses: [
      { available: [{ amount: 12345, currency: 'usd' }], pending: [] },
    ],
    url: 'https://api.stripe.com/v1/balance',
    auth: bearerAuth('rk_1'),
    expectResult: (r) =>
      expect(r).toEqual({ available: ['123.45 USD'], pending: [] }),
  },
  {
    connector: 'shopify',
    tool: 'list_orders',
    args: {},
    credentials: { shop: 'store', access_token: 'shpat' },
    responses: [
      {
        data: {
          orders: {
            nodes: [
              {
                name: '#1001',
                createdAt: 'c',
                displayFinancialStatus: 'PAID',
                displayFulfillmentStatus: 'UNFULFILLED',
                totalPriceSet: {
                  shopMoney: { amount: '10.00', currencyCode: 'USD' },
                },
                customer: null,
              },
            ],
          },
        },
      },
    ],
    url: 'https://store.myshopify.com/admin/api/',
    auth: header('X-Shopify-Access-Token', 'shpat'),
  },
  {
    connector: 'hubspot',
    tool: 'search_contacts',
    args: { query: 'kim' },
    credentials: { token: 'pat-1' },
    responses: [{ results: [{ id: '1', properties: { email: 'k@x.com' } }] }],
    url: 'https://api.hubapi.com/crm/v3/objects/contacts/search',
    auth: bearerAuth('pat-1'),
  },
  {
    connector: 'zendesk',
    tool: 'search_tickets',
    args: { query: 'refund' },
    credentials: { subdomain: 'acme', email: 'a@acme.com', api_token: 'z' },
    responses: [
      {
        results: [
          {
            id: 1,
            subject: 'S',
            status: 'open',
            priority: null,
            updated_at: 'u',
          },
        ],
      },
    ],
    url: 'https://acme.zendesk.com/api/v2/search.json',
    auth: (o) => o.basicAuth?.[0] === 'a@acme.com/token',
  },
  {
    connector: 'intercom',
    tool: 'list_conversations',
    args: {},
    credentials: { token: 'i' },
    responses: [
      {
        conversations: [
          {
            id: '1',
            title: null,
            state: 'open',
            updated_at: 0,
            source: { body: '<p>Hi</p>' },
          },
        ],
      },
    ],
    url: 'https://api.intercom.io/conversations',
    auth: bearerAuth('i'),
  },
  {
    connector: 'mailchimp',
    tool: 'list_audiences',
    args: {},
    credentials: { api_key: 'abc-us21' },
    responses: [
      {
        lists: [
          { id: 'l', name: 'N', stats: { member_count: 3, open_rate: 0.5 } },
        ],
      },
    ],
    url: 'https://us21.api.mailchimp.com/3.0/lists',
    auth: (o) => o.basicAuth?.[1] === 'abc-us21',
  },
  {
    connector: 'pipedrive',
    tool: 'list_open_deals',
    args: {},
    credentials: { api_token: 'p' },
    responses: [
      {
        data: [
          {
            id: 1,
            title: 'T',
            value: 10,
            currency: 'USD',
            stage_id: 1,
            person_name: null,
            org_name: null,
            expected_close_date: null,
          },
        ],
      },
    ],
    url: 'https://api.pipedrive.com/v1/deals',
    auth: (o) => o.query?.api_token === 'p',
  },
  // lifestyle & design
  {
    connector: 'weather',
    tool: 'get_forecast',
    args: { location: 'Seoul', days: 2 },
    responses: [
      {
        results: [
          {
            name: 'Seoul',
            country: 'South Korea',
            latitude: 37.5,
            longitude: 127,
          },
        ],
      },
      {
        timezone: 'Asia/Seoul',
        current: { time: 't', weather_code: 3, temperature_2m: 1 },
        current_units: {},
        daily: {
          time: ['d1', 'd2'],
          weather_code: [0, 61],
          temperature_2m_max: [5, 6],
          temperature_2m_min: [-1, 0],
          precipitation_probability_max: [0, 80],
        },
      },
    ],
    url: 'https://geocoding-api.open-meteo.com/v1/search',
    auth: none,
    expectResult: (r) => {
      const res = r as {
        place: string;
        current: { condition: string };
        daily: { condition: string }[];
      };
      expect(res.place).toBe('Seoul, South Korea');
      expect(res.current.condition).toBe('overcast');
      expect(res.daily[1].condition).toBe('light rain');
    },
  },
  {
    connector: 'exchange_rates',
    tool: 'convert',
    args: { amount: 100, from: 'usd', to: 'krw' },
    responses: [{ date: '2026-12-18', rates: { KRW: 1400.5 } }],
    url: 'https://api.frankfurter.dev/v1/latest',
    auth: none,
    expectResult: (r) =>
      expect(r).toMatchObject({ result: 140050, from: 'USD', to: 'KRW' }),
  },
  {
    connector: 'coingecko',
    tool: 'get_prices',
    args: { ids: 'bitcoin, ethereum' },
    responses: [{ bitcoin: { usd: 1 } }],
    url: 'https://api.coingecko.com/api/v3/simple/price',
    auth: (o) => o.query?.ids === 'bitcoin,ethereum',
  },
  {
    connector: 'tmdb',
    tool: 'search',
    args: { query: 'Parasite' },
    credentials: { token: 'eyJ' },
    responses: [
      {
        results: [
          {
            id: 1,
            title: 'Parasite',
            media_type: 'movie',
            release_date: '2019',
            vote_average: 8.5,
            overview: 'o',
          },
          { id: 2, name: 'P', media_type: 'person' },
        ],
      },
    ],
    url: 'https://api.themoviedb.org/3/search/multi',
    auth: bearerAuth('eyJ'),
    expectResult: (r) => expect(r).toHaveLength(1),
  },
  {
    connector: 'google_maps',
    tool: 'search_places',
    args: { query: 'ramen' },
    credentials: { api_key: 'AIza' },
    responses: [
      {
        places: [
          {
            displayName: { text: 'Ichiran' },
            formattedAddress: 'a',
            rating: 4.5,
          },
        ],
      },
    ],
    url: 'https://places.googleapis.com/v1/places:searchText',
    auth: header('X-Goog-Api-Key', 'AIza'),
  },
  {
    connector: 'figma',
    tool: 'get_file',
    args: { file: 'https://www.figma.com/design/AbC123/My-File?node-id=1' },
    credentials: { token: 'figd' },
    responses: [
      {
        name: 'My File',
        lastModified: 'l',
        document: {
          children: [
            { name: 'Page 1', children: [{ name: 'Frame', type: 'FRAME' }] },
          ],
        },
      },
    ],
    url: 'https://api.figma.com/v1/files/AbC123',
    auth: header('X-Figma-Token', 'figd'),
  },
];

/** The same calls made with a provider sign-in instead of a pasted key. */
const OAUTH_VARIANTS: {
  connector: string;
  credentials: Record<string, string>;
  url: string;
  auth: Case['auth'];
  expectResult?: Case['expectResult'];
}[] = [
  {
    connector: 'jira',
    credentials: {
      __auth: 'oauth',
      token: 'at',
      cloud_id: '11111111-2222-3333-4444-555555555555',
      site: 'acme.atlassian.net',
    },
    url: 'https://api.atlassian.com/ex/jira/11111111-2222-3333-4444-555555555555/rest/api/3/search/jql',
    auth: (o) => !o.basicAuth && o.headers?.Authorization === 'Bearer at',
    expectResult: (r) =>
      expect((r as { url: string }[])[0].url).toBe(
        'https://acme.atlassian.net/browse/P-1',
      ),
  },
  {
    connector: 'confluence',
    credentials: {
      __auth: 'oauth',
      token: 'at',
      cloud_id: '11111111-2222-3333-4444-555555555555',
      site: 'acme.atlassian.net',
    },
    url: 'https://api.atlassian.com/ex/confluence/11111111-2222-3333-4444-555555555555/wiki/',
    auth: (o) => o.headers?.Authorization === 'Bearer at',
  },
  {
    connector: 'gitlab',
    credentials: { __auth: 'oauth', token: 'gl' },
    url: 'https://gitlab.com/api/v4/',
    auth: (o) =>
      o.headers?.Authorization === 'Bearer gl' && !o.headers['PRIVATE-TOKEN'],
  },
  {
    connector: 'linear',
    credentials: { __auth: 'oauth', api_key: 'lin' },
    url: 'https://api.linear.app/graphql',
    auth: (o) => o.headers?.Authorization === 'Bearer lin',
  },
  {
    connector: 'figma',
    credentials: { __auth: 'oauth', token: 'fg' },
    url: 'https://api.figma.com/v1/',
    auth: (o) => o.headers?.Authorization === 'Bearer fg',
  },
  {
    connector: 'mailchimp',
    credentials: { __auth: 'oauth', api_key: 'mc-token', dc: 'us7' },
    url: 'https://us7.api.mailchimp.com/3.0/',
    auth: (o) => o.basicAuth?.[1] === 'mc-token',
  },
  {
    connector: 'pipedrive',
    credentials: {
      __auth: 'oauth',
      api_token: 'pd',
      api_domain: 'https://acme.pipedrive.com',
    },
    url: 'https://acme.pipedrive.com/api/v1/',
    auth: (o) =>
      o.headers?.Authorization === 'Bearer pd' && !o.query?.api_token,
  },
];

for (const variant of OAUTH_VARIANTS) {
  const base = CASES.find((c) => c.connector === variant.connector);
  if (!base) throw new Error(`No base case for ${variant.connector}`);
  CASES.push({
    ...base,
    credentials: variant.credentials,
    url: variant.url,
    auth: variant.auth,
    expectResult: variant.expectResult,
  });
}

function fakeHttp(responses: unknown[]) {
  const calls: { url: string; options: ConnectorRequestOptions }[] = [];
  const queue = [...responses];
  const http: ConnectorHttp = {
    request: <T>(url: string, options: ConnectorRequestOptions = {}) => {
      calls.push({ url, options });
      return Promise.resolve(queue.shift() as T);
    },
  };
  return { http, calls };
}

describe('connector tools', () => {
  it('has a request-shape case for every connector in the catalog', () => {
    const covered = new Set(CASES.map((c) => c.connector));
    const keylessByDesign = new Set(['webhook']); // covered in its own test below
    const missing = CONNECTOR_CATALOG.map((c) => c.id).filter(
      (id) => !covered.has(id) && !keylessByDesign.has(id),
    );
    expect(missing).toEqual([]);
  });

  it.each(CASES.map((c) => [`${c.connector}.${c.tool}`, c] as const))(
    '%s sends an authenticated request and maps the response',
    async (_label, c) => {
      const connector = CONNECTOR_CATALOG.find((x) => x.id === c.connector)!;
      const tool = connector.tools.find((t) => t.name === c.tool)!;
      expect(tool).toBeDefined();
      const { http, calls } = fakeHttp(c.responses);

      const result = await tool.execute(c.args, {
        credentials: c.credentials ?? {},
        http,
      });

      expect(calls.length).toBe(c.responses.length);
      expect(calls[0].url.startsWith(c.url)).toBe(true);
      expect(c.auth(calls[0].options, calls[0].url)).toBe(true);
      expect(result).toBeDefined();
      c.expectResult?.(result);
    },
  );

  it('weather falls back to OpenStreetMap for non-Latin place names', async () => {
    const tool = CONNECTOR_CATALOG.find((x) => x.id === 'weather')!.tools[0];
    const { http, calls } = fakeHttp([
      { generationtime_ms: 0.1 },
      [
        {
          lat: '37.56',
          lon: '126.97',
          name: 'Seoul',
          display_name: 'Seoul, South Korea',
        },
      ],
      {
        timezone: 'Asia/Seoul',
        current: { time: 't', weather_code: 0 },
        current_units: {},
        daily: {
          time: [],
          weather_code: [],
          temperature_2m_max: [],
          temperature_2m_min: [],
          precipitation_probability_max: [],
        },
      },
    ]);

    const res = (await tool.execute(
      { location: '서울' },
      { credentials: {}, http },
    )) as { place: string };

    expect(calls[1].url).toBe('https://nominatim.openstreetmap.org/search');
    expect(calls[2].options.query).toMatchObject({
      latitude: 37.56,
      longitude: 126.97,
    });
    expect(res.place).toBe('Seoul, South Korea');
  });

  it('webhook refuses private targets before sending', async () => {
    const tool = CONNECTOR_CATALOG.find((x) => x.id === 'webhook')!.tools[0];
    const { http, calls } = fakeHttp([]);
    await expect(
      tool.execute(
        { message: 'hi' },
        { credentials: { url: 'https://127.0.0.1/hook' }, http },
      ),
    ).rejects.toThrow('Private hosts are not allowed.');
    expect(calls).toHaveLength(0);
  });

  it('gitlab refuses a self-managed URL on a private network', async () => {
    const tool = CONNECTOR_CATALOG.find((x) => x.id === 'gitlab')!.tools[0];
    const { http, calls } = fakeHttp([]);
    await expect(
      tool.execute(
        { query: 'x' },
        { credentials: { token: 't', base_url: 'http://10.0.0.2' }, http },
      ),
    ).rejects.toThrow('Only https');
    expect(calls).toHaveLength(0);
  });
});
