import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';

/** Credits are kept in micro-won: 1 won = 1,000,000. */
export const MICRO = 1_000_000n;
export const DEFAULT_KRW_PER_USD = 1450;
/** Pay as you go at the providers' token prices: no markup by default. */
export const DEFAULT_CREDIT_MARKUP = 1;

export type UsageCharge = {
  model: string;
  chatroomId?: bigint;
  inputTokens: number;
  outputTokens: number;
  /** What the provider charged, in US dollars. */
  costUsd: number;
};

export type CreditTransactionView = {
  id: string;
  kind: string;
  amountWon: number;
  balanceAfterWon: number;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  createdAt: Date;
};

export function microToWon(micro: bigint): number {
  return Number(micro) / Number(MICRO);
}

/** Prepaid credit for paid models: balance, charges and purchases. */
@Injectable()
export class CreditService {
  private readonly logger = new Logger(CreditService.name);
  /** Won charged per US dollar the provider bills, markup included. */
  readonly wonPerUsd: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const rate = Number(config.get('CREDIT_KRW_PER_USD'));
    const markup = Number(config.get('CREDIT_MARKUP'));
    this.wonPerUsd =
      (Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_KRW_PER_USD) *
      (Number.isFinite(markup) && markup >= 1 ? markup : DEFAULT_CREDIT_MARKUP);
  }

  async balanceMicro(userId: bigint): Promise<bigint> {
    const account = await this.prisma.creditAccount.findUnique({
      where: { userId },
      select: { balanceMicro: true },
    });
    return account?.balanceMicro ?? 0n;
  }

  async hasCredit(userId: bigint): Promise<boolean> {
    return (await this.balanceMicro(userId)) > 0n;
  }

  /** Micro-won for a provider cost in dollars; at least 1 micro-won. */
  priceMicro(costUsd: number): bigint {
    if (!Number.isFinite(costUsd) || costUsd <= 0) return 0n;
    return BigInt(Math.max(1, Math.ceil(costUsd * this.wonPerUsd * 1e6)));
  }

  /**
   * Takes the cost of one paid request from the balance. The reply is already
   * sent, so the balance may go below zero; the next paid reply then waits
   * for a top-up and the free model answers.
   */
  async charge(userId: bigint, usage: UsageCharge): Promise<bigint> {
    const amount = this.priceMicro(usage.costUsd);
    return this.prisma.$transaction(async (tx) => {
      const account = await tx.creditAccount.upsert({
        where: { userId },
        create: { userId, balanceMicro: -amount },
        update: { balanceMicro: { decrement: amount } },
      });
      await tx.creditTransaction.create({
        data: {
          userId,
          kind: 'usage',
          amountMicro: -amount,
          balanceAfterMicro: account.balanceMicro,
          model: usage.model.slice(0, 255),
          chatroomId: usage.chatroomId ?? null,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          costUsdMicro: BigInt(Math.round(usage.costUsd * 1e6)),
        },
      });
      return account.balanceMicro;
    });
  }

  async history(userId: bigint, take = 50): Promise<CreditTransactionView[]> {
    const rows = await this.prisma.creditTransaction.findMany({
      where: { userId },
      orderBy: { id: 'desc' },
      take,
    });
    return rows.map((row) => ({
      id: row.id.toString(),
      kind: row.kind,
      amountWon: microToWon(row.amountMicro),
      balanceAfterWon: microToWon(row.balanceAfterMicro),
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      createdAt: row.createdAt,
    }));
  }

  logChargeFailure(userId: bigint, err: unknown) {
    this.logger.error(
      `Could not charge user ${userId.toString()} for a paid reply`,
      err instanceof Error ? err.stack : String(err),
    );
  }
}
