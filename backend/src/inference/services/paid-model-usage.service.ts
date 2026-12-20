import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { parseConfigInt } from '../../common/utils/parse-config-number.util';

export const DEFAULT_PAID_DAILY_LIMIT = 100;

/** Counts paid-model replies per user per UTC day and enforces a cap. */
@Injectable()
export class PaidModelUsageService {
  readonly dailyLimit: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.dailyLimit = parseConfigInt(
      config.get('PAID_MODEL_DAILY_LIMIT', DEFAULT_PAID_DAILY_LIMIT),
      DEFAULT_PAID_DAILY_LIMIT,
      { min: 0, max: 100_000 },
    );
  }

  /** Uses one paid reply; false when today's limit is reached. */
  async tryConsume(userId: bigint, now = new Date()): Promise<boolean> {
    if (this.dailyLimit <= 0) return false;
    const key = { userId, day: utcDay(now) };
    for (let attempt = 0; attempt < 2; attempt++) {
      const { count } = await this.prisma.paidModelUsage.updateMany({
        where: { ...key, requests: { lt: this.dailyLimit } },
        data: { requests: { increment: 1 } },
      });
      if (count === 1) return true;
      try {
        await this.prisma.paidModelUsage.create({
          data: { ...key, requests: 1 },
        });
        return true;
      } catch {
        // The row exists: either the limit is reached or another reply
        // created it just now; check once more.
      }
    }
    return false;
  }
}

function utcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}
