/**
 * Paid chat models from OpenAI, Anthropic and Google. A model id is the
 * OpenRouter slug (e.g. "anthropic/claude-sonnet-5.5"), so it works with one
 * OpenRouter key or with each company's own key.
 */
export const CLOUD_PROVIDERS = ['openai', 'anthropic', 'google'] as const;
export type CloudProvider = (typeof CLOUD_PROVIDERS)[number];

export const PROVIDER_LABELS: Record<CloudProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
};

/** Shown when PAID_CHAT_MODELS is not set; ones the catalog lacks are skipped. */
export const DEFAULT_PAID_MODELS = [
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-sol',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-haiku-5.5',
  'google/gemini-4-neon',
  'google/gemini-4-hydrogen',
  'google/gemini-3.8-flash',
];

export function cloudProviderOf(model: string): CloudProvider | undefined {
  const prefix = model.split('/')[0];
  return (CLOUD_PROVIDERS as readonly string[]).includes(prefix)
    ? (prefix as CloudProvider)
    : undefined;
}

export type CloudEndpoint = {
  url: string;
  apiKey: string;
  /** Model id the endpoint expects. */
  model: string;
  provider: CloudProvider;
  via: 'openrouter' | 'direct';
};

const DIRECT_URLS: Record<CloudProvider, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  // Anthropic and Google both offer an OpenAI-compatible endpoint.
  anthropic: 'https://api.anthropic.com/v1/chat/completions',
  google:
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
};

export const OPENROUTER_CHAT_URL =
  'https://openrouter.ai/api/v1/chat/completions';

export type CloudKeys = {
  openrouter?: string;
  openai?: string;
  anthropic?: string;
  google?: string;
};

/** Anthropic's own ids use dashes where OpenRouter uses dots (5.5 → 5-5). */
export function directModelId(model: string): string {
  const [provider, name] = model.split('/', 2);
  return provider === 'anthropic' ? name.replace(/\./g, '-') : name;
}

/** Where to send a model: its company's key wins, then OpenRouter. */
export function cloudEndpoint(
  model: string,
  keys: CloudKeys,
): CloudEndpoint | undefined {
  const provider = cloudProviderOf(model);
  if (!provider) return undefined;
  const own = keys[provider];
  if (own)
    return {
      url: DIRECT_URLS[provider],
      apiKey: own,
      model: directModelId(model),
      provider,
      via: 'direct',
    };
  if (keys.openrouter)
    return {
      url: OPENROUTER_CHAT_URL,
      apiKey: keys.openrouter,
      model,
      provider,
      via: 'openrouter',
    };
  return undefined;
}

export function readCloudKeys(get: (name: string) => string | undefined) {
  const clean = (v?: string) => v?.trim() || undefined;
  return {
    openrouter: clean(get('OPENROUTER_API_KEY')),
    openai: clean(get('OPENAI_API_KEY')),
    anthropic: clean(get('ANTHROPIC_API_KEY')),
    google: clean(get('GEMINI_API_KEY')),
  } satisfies CloudKeys;
}
