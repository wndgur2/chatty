import { scriptLanguage } from '../../common/utils/script-language';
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
  ToolArgumentError,
  stripHtml,
  truncate,
} from './helpers';

const enc = pathSegment;

/* ----------------------------------------------------------- Brave Search */

export const braveSearchConnector = defineConnector({
  id: 'brave_search',
  name: 'Brave Search',
  category: 'search',
  description: 'Search the web and news.',
  docsUrl: 'https://api-dashboard.search.brave.com/app/keys',
  authFields: [{ key: 'api_key', label: 'API key', secret: true }],
  tools: [
    {
      name: 'web_search',
      description: 'Search the web for current information.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          web?: {
            results: {
              title: string;
              url: string;
              description: string;
              age?: string;
            }[];
          };
        }>('https://api.search.brave.com/res/v1/web/search', {
          headers: { 'X-Subscription-Token': ctx.credentials.api_key },
          query: {
            q: requireString(args, 'query'),
            count: limitArg(args, 5, 20),
          },
        });
        return (res.web?.results ?? []).map((r) => ({
          title: r.title,
          url: r.url,
          snippet: stripHtml(r.description),
          age: r.age,
        }));
      },
    },
    {
      name: 'news_search',
      description: 'Search recent news articles.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          results: {
            title: string;
            url: string;
            description: string;
            age?: string;
            meta_url?: { hostname: string };
          }[];
        }>('https://api.search.brave.com/res/v1/news/search', {
          headers: { 'X-Subscription-Token': ctx.credentials.api_key },
          query: {
            q: requireString(args, 'query'),
            count: limitArg(args, 5, 20),
          },
        });
        return res.results.map((r) => ({
          title: r.title,
          url: r.url,
          source: r.meta_url?.hostname,
          snippet: stripHtml(r.description ?? ''),
          age: r.age,
        }));
      },
    },
  ],
});

/* ----------------------------------------------------------------- Tavily */

export const tavilyConnector = defineConnector({
  id: 'tavily',
  name: 'Tavily',
  category: 'search',
  description:
    'AI-oriented web search with a short answer, and page text extraction.',
  docsUrl: 'https://app.tavily.com/home',
  authFields: [
    { key: 'api_key', label: 'API key', secret: true, placeholder: 'tvly-...' },
  ],
  tools: [
    {
      name: 'search',
      description: 'Search the web and get a short answer with sources.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          answer?: string;
          results: { title: string; url: string; content: string }[];
        }>('https://api.tavily.com/search', {
          method: 'POST',
          headers: bearer(ctx.credentials.api_key),
          json: {
            query: requireString(args, 'query'),
            max_results: limitArg(args, 5, 20),
            include_answer: true,
          },
        });
        return {
          answer: res.answer,
          results: res.results.map((r) => ({
            title: r.title,
            url: r.url,
            snippet: truncate(r.content, 400),
          })),
        };
      },
    },
    {
      name: 'read_url',
      description: 'Extract the main text of a web page.',
      access: 'read',
      parameters: params({ url: { type: 'string' } }, ['url']),
      async execute(args, ctx) {
        const url = requireString(args, 'url');
        if (!/^https?:\/\//i.test(url))
          throw new ToolArgumentError('"url" must start with http(s)://');
        const res = await ctx.http.request<{
          results: { url: string; raw_content: string }[];
        }>('https://api.tavily.com/extract', {
          method: 'POST',
          headers: bearer(ctx.credentials.api_key),
          json: { urls: [url] },
        });
        const page = res.results[0];
        return page
          ? { url: page.url, text: truncate(page.raw_content, 6000) }
          : { error: 'Could not read the page.' };
      },
    },
  ],
});

/* ------------------------------------------------------------------ Naver */

const NAVER_TYPES = [
  'news',
  'blog',
  'webkr',
  'shop',
  'local',
  'encyc',
  'cafearticle',
  'kin',
];

export const naverSearchConnector = defineConnector({
  id: 'naver_search',
  name: 'Naver Search',
  category: 'search',
  description:
    'Search Naver news, blogs, web, shopping, places and encyclopedia (Korean).',
  docsUrl: 'https://developers.naver.com/apps/#/register',
  authFields: [
    { key: 'client_id', label: 'Client ID', secret: false },
    { key: 'client_secret', label: 'Client secret', secret: true },
  ],
  tools: [
    {
      name: 'search',
      description:
        'Search Naver. type: news, blog, webkr (web), shop, local (places), encyc, cafearticle or kin.',
      access: 'read',
      parameters: params(
        {
          query: { type: 'string' },
          type: { type: 'string', enum: NAVER_TYPES },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const type = optionalString(args, 'type') ?? 'webkr';
        if (!NAVER_TYPES.includes(type))
          throw new ToolArgumentError(
            `"type" must be one of ${NAVER_TYPES.join(', ')}`,
          );
        const res = await ctx.http.request<{
          items: {
            title: string;
            link: string;
            description?: string;
            pubDate?: string;
            lprice?: string;
            address?: string;
            roadAddress?: string;
            category?: string;
          }[];
        }>(`https://openapi.naver.com/v1/search/${type}.json`, {
          headers: {
            'X-Naver-Client-Id': ctx.credentials.client_id,
            'X-Naver-Client-Secret': ctx.credentials.client_secret,
          },
          query: {
            query: requireString(args, 'query'),
            display: limitArg(args, 5, type === 'local' ? 5 : 30),
          },
        });
        return res.items.map((i) => ({
          title: stripHtml(i.title),
          url: i.link,
          snippet: i.description
            ? truncate(stripHtml(i.description), 300)
            : undefined,
          date: i.pubDate,
          price: i.lprice,
          address: i.roadAddress || i.address,
          category: i.category,
        }));
      },
    },
  ],
});

/* ------------------------------------------------------------------ Kakao */

const kakaoHeaders = (ctx: ToolExecutionContext) => ({
  Authorization: `KakaoAK ${ctx.credentials.rest_api_key}`,
});

export const kakaoConnector = defineConnector({
  id: 'kakao',
  name: 'Kakao (Daum search, Kakao Map)',
  category: 'search',
  description: 'Search places on Kakao Map and the web on Daum (Korean).',
  docsUrl: 'https://developers.kakao.com/console/app',
  authFields: [{ key: 'rest_api_key', label: 'REST API key', secret: true }],
  tools: [
    {
      name: 'search_places',
      description: 'Find places by keyword, e.g. "강남역 카페".',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          documents: {
            place_name: string;
            category_name: string;
            road_address_name: string;
            address_name: string;
            phone: string;
            place_url: string;
          }[];
        }>('https://dapi.kakao.com/v2/local/search/keyword.json', {
          headers: kakaoHeaders(ctx),
          query: {
            query: requireString(args, 'query'),
            size: limitArg(args, 5, 15),
          },
        });
        return res.documents.map((d) => ({
          name: d.place_name,
          category: d.category_name,
          address: d.road_address_name || d.address_name,
          phone: d.phone || undefined,
          url: d.place_url,
        }));
      },
    },
    {
      name: 'web_search',
      description: 'Search the web on Daum.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          documents: {
            title: string;
            url: string;
            contents: string;
            datetime: string;
          }[];
        }>('https://dapi.kakao.com/v2/search/web', {
          headers: kakaoHeaders(ctx),
          query: {
            query: requireString(args, 'query'),
            size: limitArg(args, 5, 50),
          },
        });
        return res.documents.map((d) => ({
          title: stripHtml(d.title),
          url: d.url,
          snippet: truncate(stripHtml(d.contents), 300),
          date: d.datetime,
        }));
      },
    },
  ],
});

/* ---------------------------------------------------------------- YouTube */

const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

export const youtubeConnector = defineConnector({
  id: 'youtube',
  name: 'YouTube',
  category: 'search',
  description: 'Search videos and read video details.',
  docsUrl:
    'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
  authFields: [
    {
      key: 'api_key',
      label: 'Google API key',
      secret: true,
      placeholder: 'AIza...',
    },
  ],
  tools: [
    {
      name: 'search_videos',
      description: 'Search YouTube videos.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          items: {
            id: { videoId: string };
            snippet: {
              title: string;
              channelTitle: string;
              publishedAt: string;
              description: string;
            };
          }[];
        }>(`${YOUTUBE_API}/search`, {
          query: {
            part: 'snippet',
            type: 'video',
            q: requireString(args, 'query'),
            maxResults: limitArg(args, 5, 25),
            key: ctx.credentials.api_key,
          },
        });
        return res.items.map((i) => ({
          id: i.id.videoId,
          title: i.snippet.title,
          channel: i.snippet.channelTitle,
          publishedAt: i.snippet.publishedAt,
          url: `https://www.youtube.com/watch?v=${i.id.videoId}`,
        }));
      },
    },
    {
      name: 'get_video',
      description:
        "Get a video's description and view, like and comment counts.",
      access: 'read',
      parameters: params({ video_id: { type: 'string' } }, ['video_id']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          items: {
            snippet: {
              title: string;
              channelTitle: string;
              description: string;
              publishedAt: string;
            };
            statistics: {
              viewCount?: string;
              likeCount?: string;
              commentCount?: string;
            };
            contentDetails: { duration: string };
          }[];
        }>(`${YOUTUBE_API}/videos`, {
          query: {
            part: 'snippet,statistics,contentDetails',
            id: requireString(args, 'video_id'),
            key: ctx.credentials.api_key,
          },
        });
        const v = res.items[0];
        if (!v) return { error: 'Video not found.' };
        return {
          title: v.snippet.title,
          channel: v.snippet.channelTitle,
          publishedAt: v.snippet.publishedAt,
          duration: v.contentDetails.duration,
          views: v.statistics.viewCount,
          likes: v.statistics.likeCount,
          comments: v.statistics.commentCount,
          description: truncate(v.snippet.description, 1500),
        };
      },
    },
  ],
});

/* ---------------------------------------------------------------- NewsAPI */

export const newsapiConnector = defineConnector({
  id: 'newsapi',
  name: 'NewsAPI',
  category: 'search',
  description: 'Top headlines and news search across thousands of sources.',
  docsUrl: 'https://newsapi.org/account',
  authFields: [{ key: 'api_key', label: 'API key', secret: true }],
  tools: [
    {
      name: 'top_headlines',
      description: 'Top headlines by country (2-letter code) and/or category.',
      access: 'read',
      parameters: params({
        country: { type: 'string', description: 'e.g. us, kr' },
        category: {
          type: 'string',
          enum: [
            'business',
            'entertainment',
            'general',
            'health',
            'science',
            'sports',
            'technology',
          ],
        },
        query: { type: 'string' },
        limit: LIMIT_PARAM,
      }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          articles: {
            title: string;
            url: string;
            source: { name: string };
            publishedAt: string;
            description: string | null;
          }[];
        }>('https://newsapi.org/v2/top-headlines', {
          headers: { 'X-Api-Key': ctx.credentials.api_key },
          query: {
            country:
              optionalString(args, 'country') ??
              (optionalString(args, 'query') ? undefined : 'us'),
            category: optionalString(args, 'category'),
            q: optionalString(args, 'query'),
            pageSize: limitArg(args, 5, 20),
          },
        });
        return res.articles.map((a) => ({
          title: a.title,
          source: a.source.name,
          publishedAt: a.publishedAt,
          summary: truncate(a.description, 300),
          url: a.url,
        }));
      },
    },
    {
      name: 'search_news',
      description: 'Search news articles, newest first.',
      access: 'read',
      parameters: params(
        {
          query: { type: 'string' },
          language: { type: 'string', description: 'e.g. en, ko' },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          articles: {
            title: string;
            url: string;
            source: { name: string };
            publishedAt: string;
            description: string | null;
          }[];
        }>('https://newsapi.org/v2/everything', {
          headers: { 'X-Api-Key': ctx.credentials.api_key },
          query: {
            q: requireString(args, 'query'),
            language: optionalString(args, 'language'),
            sortBy: 'publishedAt',
            pageSize: limitArg(args, 5, 20),
          },
        });
        return res.articles.map((a) => ({
          title: a.title,
          source: a.source.name,
          publishedAt: a.publishedAt,
          summary: truncate(a.description, 300),
          url: a.url,
        }));
      },
    },
  ],
});

/* -------------------------------------------------------------- Wikipedia */

function wikiLang(value: string | undefined, text: string): string {
  const lang = (value ?? scriptLanguage(text)).toLowerCase();
  if (!/^[a-z]{2,3}(-[a-z]{2,8})?$/.test(lang))
    throw new ToolArgumentError('"language" must be a code like en or ko.');
  return lang;
}

type WikiSummary = {
  title: string;
  description?: string;
  summary: string;
  url?: string;
};

async function wikiSearch(
  ctx: ToolExecutionContext,
  lang: string,
  query: string,
  limit: number,
) {
  const res = await ctx.http.request<{
    query?: { search: { title: string; snippet: string }[] };
    error?: { info?: string };
  }>(`https://${lang}.wikipedia.org/w/api.php`, {
    query: {
      action: 'query',
      list: 'search',
      srsearch: query,
      srlimit: limit,
      format: 'json',
    },
  });
  // The API reports some failures (rate limits, bad input) inside a 200 body.
  if (res.error) {
    throw new ToolArgumentError(
      `Wikipedia could not search right now: ${res.error.info ?? 'unknown error'}.`,
    );
  }
  return (res.query?.search ?? []).map((s) => ({
    title: s.title,
    snippet: stripHtml(s.snippet),
    url: `https://${lang}.wikipedia.org/wiki/${enc(s.title.replace(/ /g, '_'))}`,
  }));
}

async function wikiSummary(
  ctx: ToolExecutionContext,
  lang: string,
  title: string,
): Promise<WikiSummary> {
  const res = await ctx.http.request<{
    title: string;
    description?: string;
    extract: string;
    content_urls?: { desktop?: { page: string } };
  }>(
    `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${enc(title.replace(/ /g, '_'))}`,
  );
  return {
    title: res.title,
    description: res.description,
    summary: res.extract,
    url: res.content_urls?.desktop?.page,
  };
}

export const wikipediaConnector = defineConnector({
  id: 'wikipedia',
  name: 'Wikipedia',
  category: 'knowledge',
  description: 'Search Wikipedia and read article summaries in any language.',
  docsUrl: 'https://api.wikimedia.org/wiki/Getting_started_with_Wikimedia_APIs',
  authFields: [],
  tools: [
    {
      name: 'search',
      description:
        'Look something up on Wikipedia. Returns the best matching article with its summary, plus other matches. Pass the topic as the user wrote it; the language is picked from the text.',
      access: 'read',
      parameters: params(
        {
          query: { type: 'string', description: 'Topic to look up.' },
          language: {
            type: 'string',
            description:
              'Wiki language code such as ko or en. Leave out to match the query text.',
          },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const query = requireString(args, 'query');
        const limit = limitArg(args);
        let lang = wikiLang(optionalString(args, 'language'), query);
        let results = await wikiSearch(ctx, lang, query, limit);
        // A topic in one language often has no hits on another wiki.
        const fallback = scriptLanguage(query);
        if (results.length === 0 && fallback !== lang) {
          lang = fallback;
          results = await wikiSearch(ctx, lang, query, limit);
        }
        if (results.length === 0 && lang !== 'en') {
          lang = 'en';
          results = await wikiSearch(ctx, lang, query, limit);
        }
        if (results.length === 0) {
          return {
            language: lang,
            results: [],
            note: 'No article matched. Try other words or the English name before telling the user nothing was found.',
          };
        }
        let top: WikiSummary | undefined;
        try {
          top = await wikiSummary(ctx, lang, results[0].title);
        } catch {
          top = undefined;
        }
        return {
          language: lang,
          top: top ?? results[0],
          others: results.slice(1),
        };
      },
    },
    {
      name: 'get_summary',
      description: 'Get the summary of an article by exact title.',
      access: 'read',
      parameters: params(
        { title: { type: 'string' }, language: { type: 'string' } },
        ['title'],
      ),
      async execute(args, ctx) {
        const title = requireString(args, 'title');
        const lang = wikiLang(optionalString(args, 'language'), title);
        return wikiSummary(ctx, lang, title);
      },
    },
  ],
});

/* ------------------------------------------------------------ Hacker News */

type HnHit = {
  title: string | null;
  url: string | null;
  points: number | null;
  num_comments: number | null;
  author: string;
  created_at: string;
  objectID: string;
};
const mapHn = (h: HnHit) => ({
  title: h.title,
  url: h.url ?? `https://news.ycombinator.com/item?id=${h.objectID}`,
  discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
  points: h.points,
  comments: h.num_comments,
  author: h.author,
  createdAt: h.created_at,
});

export const hackerNewsConnector = defineConnector({
  id: 'hacker_news',
  name: 'Hacker News',
  category: 'knowledge',
  description: 'Front page stories and story search.',
  docsUrl: 'https://hn.algolia.com/api',
  authFields: [],
  tools: [
    {
      name: 'front_page',
      description: 'Stories on the Hacker News front page right now.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ hits: HnHit[] }>(
          'https://hn.algolia.com/api/v1/search',
          {
            query: { tags: 'front_page', hitsPerPage: limitArg(args, 10, 30) },
          },
        );
        return res.hits.map(mapHn);
      },
    },
    {
      name: 'search',
      description: 'Search stories, most relevant first.',
      access: 'read',
      parameters: params({ query: { type: 'string' }, limit: LIMIT_PARAM }, [
        'query',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ hits: HnHit[] }>(
          'https://hn.algolia.com/api/v1/search',
          {
            query: {
              query: requireString(args, 'query'),
              tags: 'story',
              hitsPerPage: limitArg(args),
            },
          },
        );
        return res.hits.map(mapHn);
      },
    },
  ],
});

/* ----------------------------------------------------------------- Reddit */

async function redditToken(ctx: ToolExecutionContext): Promise<string> {
  const res = await ctx.http.request<{ access_token: string }>(
    'https://www.reddit.com/api/v1/access_token',
    {
      method: 'POST',
      basicAuth: [ctx.credentials.client_id, ctx.credentials.client_secret],
      form: { grant_type: 'client_credentials' },
    },
  );
  return res.access_token;
}

type RedditPost = {
  data: {
    title: string;
    subreddit: string;
    score: number;
    num_comments: number;
    permalink: string;
    url: string;
    selftext?: string;
    created_utc: number;
  };
};
const mapReddit = (p: RedditPost) => ({
  title: p.data.title,
  subreddit: p.data.subreddit,
  score: p.data.score,
  comments: p.data.num_comments,
  text: truncate(p.data.selftext, 300) || undefined,
  link: p.data.url,
  discussion: `https://www.reddit.com${p.data.permalink}`,
  createdAt: new Date(p.data.created_utc * 1000).toISOString(),
});

export const redditConnector = defineConnector({
  id: 'reddit',
  name: 'Reddit',
  category: 'knowledge',
  description: 'Search posts and read hot posts of a subreddit.',
  docsUrl: 'https://www.reddit.com/prefs/apps',
  authFields: [
    {
      key: 'client_id',
      label: 'App client ID',
      secret: false,
      helpText: 'Create a "script" app.',
    },
    { key: 'client_secret', label: 'App secret', secret: true },
  ],
  tools: [
    {
      name: 'search',
      description: 'Search posts across Reddit or within one subreddit.',
      access: 'read',
      parameters: params(
        {
          query: { type: 'string' },
          subreddit: { type: 'string', description: 'Without r/ (optional).' },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const token = await redditToken(ctx);
        const sub = optionalString(args, 'subreddit')?.replace(/^r\//, '');
        const res = await ctx.http.request<{
          data: { children: RedditPost[] };
        }>(
          sub
            ? `https://oauth.reddit.com/r/${enc(sub)}/search`
            : 'https://oauth.reddit.com/search',
          {
            headers: bearer(token),
            query: {
              q: requireString(args, 'query'),
              limit: limitArg(args, 5, 25),
              restrict_sr: sub ? true : undefined,
              sort: 'relevance',
            },
          },
        );
        return res.data.children.map(mapReddit);
      },
    },
    {
      name: 'hot_posts',
      description: 'Hot posts of a subreddit.',
      access: 'read',
      parameters: params(
        { subreddit: { type: 'string' }, limit: LIMIT_PARAM },
        ['subreddit'],
      ),
      async execute(args, ctx) {
        const token = await redditToken(ctx);
        const sub = requireString(args, 'subreddit').replace(/^r\//, '');
        const res = await ctx.http.request<{
          data: { children: RedditPost[] };
        }>(`https://oauth.reddit.com/r/${enc(sub)}/hot`, {
          headers: bearer(token),
          query: { limit: limitArg(args, 10, 50) },
        });
        return res.data.children.map(mapReddit);
      },
    },
  ],
});

export const searchConnectors = [
  braveSearchConnector,
  tavilyConnector,
  naverSearchConnector,
  kakaoConnector,
  youtubeConnector,
  newsapiConnector,
  wikipediaConnector,
  hackerNewsConnector,
  redditConnector,
];
