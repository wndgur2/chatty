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

@Injectable()
export class CloudModelCatalogService {
  private readonly logger = new Logger(CloudModelCatalogService.name);
  private readonly keys: CloudKeys;
  private readonly wanted: string[];
  private cache?: { at: number; byId: Map<string, OpenRouterModel> };

  constructor(config: ConfigService) {
    this.keys = readCloudKeys((name) => config.get<string>(name));
    const listed = config
      .get<string>('PAID_CHAT_MODELS', '')
      .split(',')
      .map((m) => m.trim())
      .filter((m) => cloudProviderOf(m));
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

  /** OpenRouter's catalog by id, or undefined when it cannot be read. */
  private async metadata(): Promise<Map<string, OpenRouterModel> | undefined> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS)
      return this.cache.byId;
    try {
      const res = await fetch(OPENROUTER_MODELS_URL, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { data?: OpenRouterModel[] };
      const byId = new Map((body.data ?? []).map((m) => [m.id, m]));
      this.cache = { at: Date.now(), byId };
      return byId;
    } catch (err) {
      this.logger.warn(
        `Could not read the paid model catalog: ${(err as Error).message}`,
      );
      return this.cache?.byId;
    }
  }
}
