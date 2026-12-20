import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  MODEL_CATALOG_PORT,
  type ChatModelInfo,
  type ModelCatalogPort,
} from '../ports/model-catalog.port';
import { CloudModelCatalogService } from '../providers/cloud/cloud-model-catalog.service';
import { cloudProviderOf } from '../providers/cloud/cloud-models';
import { PaidModelUsageService } from './paid-model-usage.service';
import { CreditService } from '../../billing/services/credit.service';

const CACHE_MS = 60_000;

export type ChatModelList = {
  defaultModel: string;
  models: ChatModelInfo[];
  /** Paid replies each signed-in user gets per day. */
  paidDailyLimit: number;
  /** Won of credit charged per US dollar of provider cost. */
  wonPerUsd: number;
};

@Injectable()
export class ModelCatalogService {
  private readonly logger = new Logger(ModelCatalogService.name);
  private cache?: { at: number; models: ChatModelInfo[] };

  constructor(
    @Inject(MODEL_CATALOG_PORT) private readonly catalog: ModelCatalogPort,
    private readonly cloud: CloudModelCatalogService,
    private readonly usage: PaidModelUsageService,
    private readonly credits: CreditService,
  ) {}

  async list(): Promise<ChatModelList> {
    return {
      defaultModel: this.catalog.defaultChatModel(),
      models: await this.available(),
      paidDailyLimit: this.usage.dailyLimit,
      wonPerUsd: this.credits.wonPerUsd,
    };
  }

  /** Whether a buddy can be set to this model now. */
  async isInstalled(model: string): Promise<boolean> {
    return (await this.available()).some((m) => m.id === model);
  }

  /** Whether a signed-in user may pick paid models. */
  canUsePaid(userId: bigint): Promise<boolean> {
    return this.usage.isAllowed(userId);
  }

  isPaid(model: string | null | undefined): boolean {
    return !!model && cloudProviderOf(model) !== undefined;
  }

  /**
   * The model a buddy should use, or undefined for the free default: when its
   * model was removed, when a paid model's buddy has no signed-in owner, when
   * the owner has no credit left, or used up today's paid replies.
   */
  async resolve(
    model: string | null | undefined,
    ownerUserId?: bigint | null,
  ): Promise<string | undefined> {
    if (!model) return undefined;
    if (!(await this.isInstalled(model))) {
      this.logger.warn(
        `Buddy model "${model}" is not available; using default.`,
      );
      return undefined;
    }
    if (!this.isPaid(model)) return model;
    if (!ownerUserId) return undefined;
    if (!(await this.credits.hasCredit(ownerUserId))) {
      this.logger.log(
        `User ${ownerUserId.toString()} has no credit left; using default.`,
      );
      return undefined;
    }
    if (!(await this.usage.tryConsume(ownerUserId))) {
      this.logger.log(
        `User ${ownerUserId.toString()} reached the paid daily limit; using default.`,
      );
      return undefined;
    }
    return model;
  }

  private async available(): Promise<ChatModelInfo[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) {
      return this.cache.models;
    }
    const [free, paid] = await Promise.all([
      this.catalog.listChatModels().catch((err: Error) => {
        this.logger.warn('Could not list chat models', err);
        return undefined;
      }),
      this.usage.dailyLimit > 0
        ? this.cloud.listChatModels().catch((err: Error) => {
            this.logger.warn('Could not list paid models', err);
            return [] as ChatModelInfo[];
          })
        : Promise.resolve([] as ChatModelInfo[]),
    ]);
    if (!free && this.cache) return this.cache.models;
    const models = [
      ...(free ?? []).map((m) => ({ ...m, tier: 'free' as const })),
      ...paid,
    ];
    // A failed free listing is not cached, so the next call tries again.
    if (free) this.cache = { at: Date.now(), models };
    return models;
  }
}
