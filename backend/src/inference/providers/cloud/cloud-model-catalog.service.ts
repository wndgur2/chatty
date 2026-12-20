import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ChatModelInfo } from '../../ports/model-catalog.port';
import {
  CLOUD_PROVIDERS,
  DEFAULT_PAID_MODELS,
  cloudEndpoint,
  cloudProviderOf,
  readCloudKeys,
  type CloudKeys,
} from './cloud-models';

/** Public list with names, prices and features; no key needed. */
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const CACHE_MS = 6 * 60 * 60 * 1000;
/** After a failed fetch, wait this long before trying again. */
const RETRY_MS = 5 * 60 * 1000;

/** "company/model" with no variant suffix, so it maps to a direct id too. */
export function isSimpleCloudId(id: string): boolean {
  return (
    cloudProviderOf(id) !== undefined && /^[a-z]+\/[A-Za-z0-9._-]+$/.test(id)
  );
}

type OpenRouterModel = {
  id: string;
  name?: string;
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
};

function perMillion(price?: string): number | undefined {
  const n = Number(price);
  return Number.isFinite(n) && price !== undefined
    ? Math.round(n * 1e6 * 1000) / 1000
    : undefined;
}

/** "Anthropic: Claude Sonnet 5.5" → "Claude Sonnet 5.5" */
function cleanName(name: string | undefined, id: string): string {
  if (!name) return id.split('/')[1] ?? id;
  return name.replace(/^[^:]+:\s*/, '');
}

/** Used when a model's price is unknown; above every default model. */
export const FALLBACK_PRICE_PER_MILLION = { input: 10, output: 50 };

@Injectable()
export class CloudModelCatalogService {
  private readonly logger = new Logger(CloudModelCatalogService.name);
  private readonly keys: CloudKeys;
  private readonly wanted: string[];
  private cache?: { at: number; byId: Map<string, OpenRouterModel> };
  private failedAt?: number;
  private inFlight?: Promise<Map<string, OpenRouterModel> | undefined>;

  constructor(config: ConfigService) {
    this.keys = readCloudKeys((name) => config.get<string>(name));
    const listed = config
      .get<string>('PAID_CHAT_MODELS', '')
      .split(',')
      .map((m) => m.trim())
      .filter(isSimpleCloudId);
    this.wanted = listed.length ? listed : DEFAULT_PAID_MODELS;
  }

  /** Companies whose models can be called with the keys on this server. */
  enabledProviders(): string[] {
    return CLOUD_PROVIDERS.filter((p) => cloudEndpoint(`${p}/x`, this.keys));
  }

  isPaidModel(model: string): boolean {
    return cloudProviderOf(model) !== undefined;
  }

  /** Paid models that can be called now, with names and prices. */
  async listChatModels(): Promise<ChatModelInfo[]> {
    const callable = this.wanted.filter((m) => cloudEndpoint(m, this.keys));
    if (!callable.length) return [];
    const byId = await this.metadata();
    return callable
      .filter((id) => !byId || byId.has(id))
      .map((id) => {
        const meta = byId?.get(id);
        const input = perMillion(meta?.pricing?.prompt);
        const output = perMillion(meta?.pricing?.completion);
        return {
          id,
          label: cleanName(meta?.name, id),
          tier: 'paid' as const,
          provider: cloudProviderOf(id),
          supportsTools: meta
            ? (meta.supported_parameters ?? []).includes('tools')
            : true,
          ...(input !== undefined && output !== undefined
            ? { pricePerMillion: { input, output } }
            : {}),
        };
      });
  }

  /**
   * Dollars per million input and output tokens. When the catalog cannot be
   * read, a high price is used so a reply is never charged below its cost.
   */
  async priceOf(model: string): Promise<{ input: number; output: number }> {
    const meta = (await this.metadata())?.get(model);
    const input = perMillion(meta?.pricing?.prompt);
    const output = perMillion(meta?.pricing?.completion);
    return input !== undefined && output !== undefined
      ? { input, output }
      : FALLBACK_PRICE_PER_MILLION;
  }

  /** OpenRouter's catalog by id, or undefined when it cannot be read. */
  private metadata(): Promise<Map<string, OpenRouterModel> | undefined> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS)
      return Promise.resolve(this.cache.byId);
    if (this.failedAt && Date.now() - this.failedAt < RETRY_MS)
      return Promise.resolve(this.cache?.byId);
    this.inFlight ??= this.fetchMetadata().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  private async fetchMetadata(): Promise<
    Map<string, OpenRouterModel> | undefined
  > {
    try {
      const res = await fetch(OPENROUTER_MODELS_URL, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { data?: OpenRouterModel[] };
      const byId = new Map((body.data ?? []).map((m) => [m.id, m]));
      this.cache = { at: Date.now(), byId };
      this.failedAt = undefined;
      return byId;
    } catch (err) {
      this.failedAt = Date.now();
      this.logger.warn(
        `Could not read the paid model catalog: ${(err as Error).message}`,
      );
      return this.cache?.byId;
    }
  }
}
