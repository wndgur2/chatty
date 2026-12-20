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
  ToolArgumentError,
  truncate,
} from './helpers';

const enc = pathSegment;

/* --------------------------------------------------- Weather (Open-Meteo) */

const WEATHER_CODES: Record<number, string> = {
  0: 'clear sky',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'rime fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'dense drizzle',
  56: 'freezing drizzle',
  57: 'freezing drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  66: 'freezing rain',
  67: 'freezing rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light showers',
  81: 'showers',
  82: 'violent showers',
  85: 'snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorm',
  96: 'thunderstorm with hail',
  99: 'thunderstorm with heavy hail',
};

type Geo = {
  name: string;
  country?: string;
  admin1?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
};

async function geocode(ctx: ToolExecutionContext, place: string): Promise<Geo> {
  const res = await ctx.http.request<{ results?: Geo[] }>(
    'https://geocoding-api.open-meteo.com/v1/search',
    { query: { name: place, count: 1, format: 'json' } },
  );
  const hit = res.results?.[0];
  if (hit) return hit;
  // Open-Meteo only matches Latin names; OpenStreetMap also knows "서울" or "東京".
  const osm = await ctx.http.request<
    { lat: string; lon: string; name: string; display_name: string }[]
  >('https://nominatim.openstreetmap.org/search', {
    query: { q: place, format: 'jsonv2', limit: 1, 'accept-language': 'en' },
  });
  const found = osm[0];
  if (!found) {
    throw new ToolArgumentError(`Could not find a place called "${place}".`);
  }
  return {
    name: found.display_name,
    latitude: Number(found.lat),
    longitude: Number(found.lon),
  };
}

export const weatherConnector = defineConnector({
  id: 'weather',
  name: 'Weather',
  category: 'lifestyle',
  description:
    'Current weather and daily forecast for any place (Open-Meteo, no key needed).',
  docsUrl: 'https://open-meteo.com/en/docs',
  authFields: [],
  tools: [
    {
      name: 'get_forecast',
      description:
        'Current conditions and a daily forecast for a city or place.',
      access: 'read',
      parameters: params(
        {
          location: {
            type: 'string',
            description: 'City or place name, e.g. Seoul.',
          },
          days: {
            type: 'integer',
            description: 'Forecast days, 1-7 (default 3).',
          },
        },
        ['location'],
      ),
      async execute(args, ctx) {
        const place = await geocode(ctx, requireString(args, 'location'));
        const days = Math.min(
          Math.max(Math.trunc(optionalNumber(args, 'days') ?? 3), 1),
          7,
        );
        const res = await ctx.http.request<{
          current: Record<string, number | string>;
          current_units: Record<string, string>;
          daily: {
            time: string[];
            weather_code: number[];
            temperature_2m_max: number[];
            temperature_2m_min: number[];
            precipitation_probability_max: (number | null)[];
          };
          timezone: string;
        }>('https://api.open-meteo.com/v1/forecast', {
          query: {
            latitude: place.latitude,
            longitude: place.longitude,
            current:
              'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
            daily:
              'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
            timezone: 'auto',
            forecast_days: days,
          },
        });
        const c = res.current;
        return {
          place: [place.name, place.admin1, place.country]
            .filter(Boolean)
            .join(', '),
          timezone: res.timezone,
          current: {
            time: c.time,
            condition:
              WEATHER_CODES[Number(c.weather_code)] ?? `code ${c.weather_code}`,
            temperatureC: c.temperature_2m,
            feelsLikeC: c.apparent_temperature,
            humidityPercent: c.relative_humidity_2m,
            precipitationMm: c.precipitation,
            windKmh: c.wind_speed_10m,
          },
          daily: res.daily.time.map((date, i) => ({
            date,
            condition:
              WEATHER_CODES[res.daily.weather_code[i]] ??
              `code ${res.daily.weather_code[i]}`,
            minC: res.daily.temperature_2m_min[i],
            maxC: res.daily.temperature_2m_max[i],
            rainChancePercent: res.daily.precipitation_probability_max[i],
          })),
        };
      },
    },
  ],
});

/* ------------------------------------------- Exchange rates (Frankfurter) */

function currency(value: string, key: string): string {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code))
    throw new ToolArgumentError(`"${key}" must be a 3-letter currency code.`);
  return code;
}

export const exchangeRatesConnector = defineConnector({
  id: 'exchange_rates',
  name: 'Exchange Rates',
  category: 'lifestyle',
  description:
    'Daily reference exchange rates from the European Central Bank (no key needed).',
  docsUrl: 'https://frankfurter.dev/',
  authFields: [],
  tools: [
    {
      name: 'convert',
      description: 'Convert an amount between currencies, e.g. 100 USD to KRW.',
      access: 'read',
      parameters: params(
        {
          amount: { type: 'number' },
          from: { type: 'string' },
          to: { type: 'string' },
        },
        ['amount', 'from', 'to'],
      ),
      async execute(args, ctx) {
        const from = currency(requireString(args, 'from'), 'from');
        const to = currency(requireString(args, 'to'), 'to');
        const amount = requireNumber(args, 'amount');
        if (from === to) return { amount, from, to, result: amount };
        const res = await ctx.http.request<{
          date: string;
          rates: Record<string, number>;
        }>('https://api.frankfurter.dev/v1/latest', {
          query: { base: from, symbols: to },
        });
        const rate = res.rates[to];
        if (rate === undefined)
          throw new ToolArgumentError(`No rate for ${from} to ${to}.`);
        return {
          amount,
          from,
          to,
          rate,
          result: Math.round(amount * rate * 100) / 100,
          date: res.date,
        };
      },
    },
    {
      name: 'latest_rates',
      description:
        'Latest rates for a base currency, optionally limited to some currencies.',
      access: 'read',
      parameters: params({
        base: { type: 'string', description: 'Default USD.' },
        symbols: {
          type: 'string',
          description: 'Comma-separated, e.g. "KRW,JPY,EUR".',
        },
      }),
      async execute(args, ctx) {
        const base = currency(optionalString(args, 'base') ?? 'USD', 'base');
        const symbols = optionalString(args, 'symbols')
          ?.split(',')
          .map((s) => currency(s, 'symbols'))
          .join(',');
        return ctx.http.request('https://api.frankfurter.dev/v1/latest', {
          query: { base, symbols },
        });
      },
    },
  ],
});

/* -------------------------------------------------------------- CoinGecko */

function coingeckoHeaders(ctx: ToolExecutionContext): Record<string, string> {
  return ctx.credentials.api_key
    ? { 'x-cg-demo-api-key': ctx.credentials.api_key }
    : {};
}

export const coingeckoConnector = defineConnector({
  id: 'coingecko',
  name: 'CoinGecko',
  category: 'lifestyle',
  description: 'Cryptocurrency prices and trending coins.',
  docsUrl: 'https://www.coingecko.com/en/developers/dashboard',
  authFields: [
    {
      key: 'api_key',
      label: 'Demo API key',
      secret: true,
      optional: true,
      helpText: 'Optional; raises the rate limit.',
    },
  ],
  tools: [
    {
      name: 'get_prices',
      description:
        'Current price and 24h change. ids are CoinGecko ids such as bitcoin, ethereum, solana.',
      access: 'read',
      parameters: params(
        {
          ids: { type: 'string', description: 'Comma-separated coin ids.' },
          vs_currency: {
            type: 'string',
            description: 'Default usd; e.g. krw.',
          },
        },
        ['ids'],
      ),
      async execute(args, ctx) {
        const vs = (optionalString(args, 'vs_currency') ?? 'usd').toLowerCase();
        return ctx.http.request(
          'https://api.coingecko.com/api/v3/simple/price',
          {
            headers: coingeckoHeaders(ctx),
            query: {
              ids: requireString(args, 'ids').toLowerCase().replace(/\s+/g, ''),
              vs_currencies: vs,
              include_24hr_change: true,
              include_market_cap: true,
            },
          },
        );
      },
    },
    {
      name: 'search_coins',
      description: 'Find a coin id by name or symbol.',
      access: 'read',
      parameters: params({ query: { type: 'string' } }, ['query']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          coins: {
            id: string;
            name: string;
            symbol: string;
            market_cap_rank: number | null;
          }[];
        }>('https://api.coingecko.com/api/v3/search', {
          headers: coingeckoHeaders(ctx),
          query: { query: requireString(args, 'query') },
        });
        return res.coins.slice(0, 10).map((c) => ({
          id: c.id,
          name: c.name,
          symbol: c.symbol,
          rank: c.market_cap_rank,
        }));
      },
    },
    {
      name: 'trending',
      description: 'Coins trending on CoinGecko in the last 24 hours.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const res = await ctx.http.request<{
          coins: {
            item: {
              id: string;
              name: string;
              symbol: string;
              market_cap_rank: number | null;
            };
          }[];
        }>('https://api.coingecko.com/api/v3/search/trending', {
          headers: coingeckoHeaders(ctx),
        });
        return res.coins.map(({ item }) => ({
          id: item.id,
          name: item.name,
          symbol: item.symbol,
          rank: item.market_cap_rank,
        }));
      },
    },
  ],
});

/* ------------------------------------------------------------------- TMDB */

const TMDB_API = 'https://api.themoviedb.org/3';

type TmdbItem = {
  id: number;
  title?: string;
  name?: string;
  media_type?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average: number;
  overview: string;
};

const mapTmdb = (m: TmdbItem) => ({
  id: m.id,
  title: m.title ?? m.name,
  type: m.media_type ?? (m.title ? 'movie' : 'tv'),
  released: m.release_date ?? m.first_air_date,
  rating: m.vote_average,
  overview: truncate(m.overview, 300),
});

export const tmdbConnector = defineConnector({
  id: 'tmdb',
  name: 'TMDB (Movies & TV)',
  category: 'lifestyle',
  description: 'Search movies and TV shows and see what is trending.',
  docsUrl: 'https://www.themoviedb.org/settings/api',
  authFields: [
    {
      key: 'token',
      label: 'API read access token',
      secret: true,
      placeholder: 'eyJ...',
    },
  ],
  tools: [
    {
      name: 'search',
      description: 'Search movies and TV shows by title.',
      access: 'read',
      parameters: params(
        {
          query: { type: 'string' },
          language: { type: 'string', description: 'e.g. en-US, ko-KR' },
          limit: LIMIT_PARAM,
        },
        ['query'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ results: TmdbItem[] }>(
          `${TMDB_API}/search/multi`,
          {
            headers: bearer(ctx.credentials.token),
            query: {
              query: requireString(args, 'query'),
              language: optionalString(args, 'language') ?? 'en-US',
            },
          },
        );
        return res.results
          .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
          .slice(0, limitArg(args))
          .map(mapTmdb);
      },
    },
    {
      name: 'trending',
      description: 'Trending movies or TV shows this week.',
      access: 'read',
      parameters: params({
        type: { type: 'string', enum: ['movie', 'tv', 'all'] },
        language: { type: 'string' },
        limit: LIMIT_PARAM,
      }),
      async execute(args, ctx) {
        const type = optionalString(args, 'type') ?? 'all';
        if (!['movie', 'tv', 'all'].includes(type))
          throw new ToolArgumentError('"type" must be movie, tv or all.');
        const res = await ctx.http.request<{ results: TmdbItem[] }>(
          `${TMDB_API}/trending/${type}/week`,
          {
            headers: bearer(ctx.credentials.token),
            query: { language: optionalString(args, 'language') ?? 'en-US' },
          },
        );
        return res.results.slice(0, limitArg(args, 10, 20)).map(mapTmdb);
      },
    },
  ],
});

/* ------------------------------------------------------------ Google Maps */

export const googleMapsConnector = defineConnector({
  id: 'google_maps',
  name: 'Google Maps',
  category: 'lifestyle',
  description: 'Find places with ratings, addresses and opening status.',
  docsUrl: 'https://console.cloud.google.com/google/maps-apis/credentials',
  authFields: [
    {
      key: 'api_key',
      label: 'API key',
      secret: true,
      placeholder: 'AIza...',
      helpText: 'Enable "Places API (New)".',
    },
  ],
  tools: [
    {
      name: 'search_places',
      description: 'Search places, e.g. "ramen near Shibuya station".',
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
          places?: {
            displayName?: { text: string };
            formattedAddress?: string;
            rating?: number;
            userRatingCount?: number;
            googleMapsUri?: string;
            currentOpeningHours?: { openNow?: boolean };
          }[];
        }>('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'X-Goog-Api-Key': ctx.credentials.api_key,
            'X-Goog-FieldMask':
              'places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.googleMapsUri,places.currentOpeningHours.openNow',
          },
          json: {
            textQuery: requireString(args, 'query'),
            maxResultCount: limitArg(args, 5, 20),
            languageCode: optionalString(args, 'language'),
          },
        });
        return (res.places ?? []).map((p) => ({
          name: p.displayName?.text,
          address: p.formattedAddress,
          rating: p.rating,
          reviews: p.userRatingCount,
          openNow: p.currentOpeningHours?.openNow,
          url: p.googleMapsUri,
        }));
      },
    },
  ],
});

/* ------------------------------------------------------------------ Figma */

const FIGMA_API = 'https://api.figma.com/v1';
const figmaHeaders = (ctx: ToolExecutionContext): Record<string, string> =>
  ctx.credentials.__auth === 'oauth'
    ? bearer(ctx.credentials.token)
    : { 'X-Figma-Token': ctx.credentials.token };

function figmaFileKey(value: string): string {
  const match = value.match(
    /figma\.com\/(?:file|design|board|proto)\/([A-Za-z0-9]+)/,
  );
  return match ? match[1] : value.trim();
}

export const figmaConnector = defineConnector({
  id: 'figma',
  name: 'Figma',
  category: 'design',
  description: "Read a file's pages and comments; leave comments.",
  docsUrl: 'https://help.figma.com/hc/en-us/articles/8085703771159',
  authFields: [
    {
      key: 'token',
      label: 'Personal access token',
      secret: true,
      placeholder: 'figd_...',
    },
  ],
  tools: [
    {
      name: 'get_file',
      description:
        'File name, last change and pages. Accepts a file key or a Figma URL.',
      access: 'read',
      parameters: params({ file: { type: 'string' } }, ['file']),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          name: string;
          lastModified: string;
          document: {
            children: {
              name: string;
              children?: { name: string; type: string }[];
            }[];
          };
        }>(
          `${FIGMA_API}/files/${enc(figmaFileKey(requireString(args, 'file')))}`,
          {
            headers: figmaHeaders(ctx),
            query: { depth: 2 },
          },
        );
        return {
          name: res.name,
          lastModified: res.lastModified,
          pages: res.document.children.map((p) => ({
            name: p.name,
            frames: (p.children ?? []).slice(0, 30).map((f) => f.name),
          })),
        };
      },
    },
    {
      name: 'list_comments',
      description: 'Comments on a file, newest first.',
      access: 'read',
      parameters: params({ file: { type: 'string' }, limit: LIMIT_PARAM }, [
        'file',
      ]),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          comments: {
            message: string;
            created_at: string;
            resolved_at: string | null;
            user: { handle: string };
          }[];
        }>(
          `${FIGMA_API}/files/${enc(figmaFileKey(requireString(args, 'file')))}/comments`,
          { headers: figmaHeaders(ctx) },
        );
        return res.comments.slice(0, limitArg(args, 10, 100)).map((c) => ({
          author: c.user.handle,
          message: truncate(c.message, 500),
          createdAt: c.created_at,
          resolved: c.resolved_at !== null,
        }));
      },
    },
    {
      name: 'post_comment',
      description: 'Leave a comment on a file.',
      access: 'write',
      parameters: params(
        { file: { type: 'string' }, message: { type: 'string' } },
        ['file', 'message'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ id: string }>(
          `${FIGMA_API}/files/${enc(figmaFileKey(requireString(args, 'file')))}/comments`,
          {
            method: 'POST',
            headers: figmaHeaders(ctx),
            json: { message: requireString(args, 'message') },
          },
        );
        return { commentId: res.id };
      },
    },
  ],
});

export const lifestyleConnectors = [
  weatherConnector,
  exchangeRatesConnector,
  coingeckoConnector,
  tmdbConnector,
  googleMapsConnector,
];

export const designConnectors = [figmaConnector];
