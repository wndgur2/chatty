import { ConfigService } from '@nestjs/config';
import { PaidModelUsageService } from './paid-model-usage.service';

const config = (env: Record<string, string> = {}) =>
  ({ get: (k: string, d: unknown) => env[k] ?? d }) as unknown as ConfigService;

describe('PaidModelUsageService', () => {
  const now = new Date('2026-12-21T23:30:00+09:00'); // 14:30 UTC
  const day = new Date('2026-12-21T00:00:00Z');

  const setup = (env: Record<string, string> = {}) => {
    const prisma = {
      paidModelUsage: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
        aggregate: jest.fn().mockResolvedValue({ _sum: { requests: 10 } }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ username: 'Sam' }),
      },
    };
    return {
      prisma,
      service: new PaidModelUsageService(prisma as never, config(env)),
    };
  };

  it('counts the first reply of the day', async () => {
    const { service, prisma } = setup();
    expect(await service.tryConsume(7n, now)).toBe(true);
    expect(prisma.paidModelUsage.updateMany).toHaveBeenCalledWith({
      where: { userId: 7n, day, requests: { lt: 100 } },
      data: { requests: { increment: 1 } },
    });
    expect(prisma.paidModelUsage.create).toHaveBeenCalledWith({
      data: { userId: 7n, day, requests: 1 },
    });
  });

  it('adds to an existing day under the limit', async () => {
    const { service, prisma } = setup({ PAID_MODEL_DAILY_LIMIT: '5' });
    prisma.paidModelUsage.updateMany.mockResolvedValue({ count: 1 });
    expect(await service.tryConsume(7n, now)).toBe(true);
    expect(prisma.paidModelUsage.create).not.toHaveBeenCalled();
  });

  it('refuses once the limit is reached', async () => {
    const { service, prisma } = setup({ PAID_MODEL_DAILY_LIMIT: '5' });
    prisma.paidModelUsage.create.mockRejectedValue(new Error('duplicate'));
    expect(await service.tryConsume(7n, now)).toBe(false);
    expect(prisma.paidModelUsage.updateMany).toHaveBeenCalledTimes(2);
  });

  it('turns paid models off with a limit of 0', async () => {
    const { service, prisma } = setup({ PAID_MODEL_DAILY_LIMIT: '0' });
    expect(await service.tryConsume(7n, now)).toBe(false);
    expect(prisma.paidModelUsage.updateMany).not.toHaveBeenCalled();
  });

  it('stops everyone once the server-wide daily cap is reached', async () => {
    const { service, prisma } = setup({ PAID_MODEL_GLOBAL_DAILY_LIMIT: '10' });
    expect(await service.tryConsume(7n, now)).toBe(false);
    expect(prisma.paidModelUsage.aggregate).toHaveBeenCalledWith({
      where: { day },
      _sum: { requests: true },
    });
    expect(prisma.paidModelUsage.updateMany).not.toHaveBeenCalled();
  });

  it('allows only listed usernames when PAID_MODEL_USERS is set', async () => {
    const { service } = setup({ PAID_MODEL_USERS: 'sam, dana' });
    expect(await service.isAllowed(7n)).toBe(true);
    const other = setup({ PAID_MODEL_USERS: 'dana' });
    expect(await other.service.isAllowed(7n)).toBe(false);
    expect(await other.service.tryConsume(7n, now)).toBe(false);
  });
});
