import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  MODEL_CATALOG_PORT,
  type ChatModelInfo,
  type ModelCatalogPort,
} from '../ports/model-catalog.port';

const CACHE_MS = 60_000;

export type ChatModelList = {
  defaultModel: string;
  models: ChatModelInfo[];
};

@Injectable()
export class ModelCatalogService {
  private readonly logger = new Logger(ModelCatalogService.name);
  private cache?: { at: number; models: ChatModelInfo[] };

  constructor(
    @Inject(MODEL_CATALOG_PORT) private readonly catalog: ModelCatalogPort,
  ) {}

  async list(): Promise<ChatModelList> {
    return {
      defaultModel: this.catalog.defaultChatModel(),
      models: await this.installed(),
    };
  }

  async isInstalled(model: string): Promise<boolean> {
    return (await this.installed()).some((m) => m.id === model);
  }

  /**
   * The model a buddy should use: its own when still installed, otherwise
   * undefined so the provider falls back to the default.
   */
  async resolve(model: string | null | undefined): Promise<string | undefined> {
    if (!model) return undefined;
    if (await this.isInstalled(model)) return model;
    this.logger.warn(`Buddy model "${model}" is not installed; using default.`);
    return undefined;
  }

  private async installed(): Promise<ChatModelInfo[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) {
      return this.cache.models;
    }
    try {
      const models = await this.catalog.listChatModels();
      this.cache = { at: Date.now(), models };
      return models;
    } catch (err) {
      this.logger.warn('Could not list chat models', err as Error);
      return this.cache?.models ?? [];
    }
  }
}
