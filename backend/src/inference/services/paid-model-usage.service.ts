import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { parseConfigInt } from '../../common/utils/parse-config-number.util';

export const DEFAULT_PAID_DAILY_LIMIT = 100;
/** Paid replies for all users together per UTC day. */
export const DEFAULT_PAID_GLOBAL_DAILY_LIMIT = 1000;

/** Counts paid-model replies per user per UTC day and enforces a cap. */
@Injectable()
export class PaidModelUsageService {
  readonly dailyLimit: number;
  readonly globalDailyLimit: number;
  /** Usernames allowed to use paid models; empty means every signed-in user. */
  private readonly allowedUsers: Set<string>;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.dailyLimit = parseConfigInt(
      config.get('PAID_MODEL_DAILY_LIMIT', DEFAULT_PAID_DAILY_LIMIT),
      DEFAULT_PAID_DAILY_LIMIT,
      { min: 0, max: 100_000 },
    );
    this.globalDailyLimit = parseConfigInt(
      config.get(
        'PAID_MODEL_GLOBAL_DAILY_LIMIT',
        DEFAULT_PAID_GLOBAL_DAILY_LIMIT,
      ),
      DEFAULT_PAID_GLOBAL_DAILY_LIMIT,
      { min: 0, max: 10_000_000 },
    );
    this.allowedUsers = new Set(
      String(config.get('PAID_MODEL_USERS', '') ?? '')
        .split(',')
        .map((u) => u.trim().toLowerCase())
        .filter(Boolean),
    );
  }

  /** Whether this user may pick paid models at all. */
  async isAllowed(userId: bigint): Promise<boolean> {
    if (this.dailyLimit <= 0 || this.globalDailyLimit <= 0) return false;
    if (!this.allowedUsers.size) return true;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true },
    });
    return !!user && this.allowedUsers.has(user.username.toLowerCase());
  }

  /** Uses one paid reply; false when today's limit is reached. */
  async tryConsume(userId: bigint, now = new Date()): Promise<boolean> {
    if (!(await this.isAllowed(userId))) return false;
    const key = { userId, day: utcDay(now) };
    const total = await this.prisma.paidModelUsage.aggregate({
      where: { day: key.day },
      _sum: { requests: true },
    });
    if ((total._sum.requests ?? 0) >= this.globalDailyLimit) return false;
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
