import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BillingService } from './billing.service';
import { CreditService, MICRO } from './credit.service';

function prismaMock() {
  const prisma = {
    paymentOrder: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    creditAccount: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ balanceMicro: 10_000n * MICRO }),
      upsert: jest.fn().mockResolvedValue({ balanceMicro: 10_000n * MICRO }),
    },
    creditTransaction: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  return prisma;
}

const config = (values: Record<string, string>) => ({
  get: (key: string) => values[key],
});

describe('BillingService', () => {
  const setup = (enabled = true) => {
    const prisma = prismaMock();
    const credits = new CreditService(prisma as never, config({}) as never);
    const toss = {
      enabled,
      testMode: true,
      clientKey: enabled ? 'test_ck_x' : undefined,
      confirm: jest.fn(),
    };
    return {
      prisma,
      toss,
      service: new BillingService(prisma as never, credits, toss as never),
    };
  };
  const order = {
    id: 'chatty-abc123',
    userId: 7n,
    packId: 'won10000',
    amountKrw: 10_000,
    creditMicro: 10_000n * MICRO,
    status: 'pending',
    paymentKey: null,
    failure: null,
  };
  const input = { paymentKey: 'pk_1', orderId: order.id, amount: 10_000 };

  it('creates an order for a known pack', async () => {
    const { service, prisma } = setup();
    const created = await service.createOrder(7n, 'won10000');
    expect(created).toMatchObject({ amount: 10_000, clientKey: 'test_ck_x' });
    expect(created.orderId).toMatch(/^chatty-[0-9a-f]{24}$/);
    expect(created.customerKey).toMatch(/^cus_[0-9a-f]{40}$/);
    expect(prisma.paymentOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 7n,
        amountKrw: 10_000,
        creditMicro: 10_000n * MICRO,
      }) as unknown,
    });
    await expect(service.createOrder(7n, 'won1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses orders when payments are not set up', async () => {
    const { service } = setup(false);
    await expect(service.createOrder(7n, 'won5000')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('adds the credit once when Toss approves', async () => {
    const { service, prisma, toss } = setup();
    prisma.paymentOrder.findUnique.mockResolvedValue(order);
    toss.confirm.mockResolvedValue({
      ok: true,
      payment: { status: 'DONE', totalAmount: 10_000, method: '카드' },
    });
    const result = await service.confirm(7n, input);
    expect(result).toEqual({
      status: 'paid',
      creditWon: 10_000,
      balanceWon: 10_000,
    });
    expect(toss.confirm).toHaveBeenCalledWith(input);
    expect(prisma.creditTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'purchase',
        amountMicro: 10_000n * MICRO,
        orderId: order.id,
      }) as unknown,
    });

    // A second request that lost the race adds nothing.
    prisma.creditTransaction.create.mockClear();
    prisma.paymentOrder.updateMany.mockResolvedValue({ count: 0 });
    await service.confirm(7n, input);
    expect(prisma.creditTransaction.create).not.toHaveBeenCalled();
  });

  it('does not call Toss again for a paid order', async () => {
    const { service, prisma, toss } = setup();
    prisma.paymentOrder.findUnique.mockResolvedValue({
      ...order,
      status: 'paid',
    });
    expect((await service.confirm(7n, input)).status).toBe('paid');
    expect(toss.confirm).not.toHaveBeenCalled();
  });

  it('rejects another user, a changed amount and a refused payment', async () => {
    const { service, prisma, toss } = setup();
    prisma.paymentOrder.findUnique.mockResolvedValue(order);
    await expect(service.confirm(8n, input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.confirm(7n, { ...input, amount: 100 }),
    ).rejects.toThrow('The amount does not match the order.');
    expect(toss.confirm).not.toHaveBeenCalled();

    toss.confirm.mockResolvedValue({
      ok: false,
      refused: true,
      code: 'REJECT_CARD_COMPANY',
      message: 'Card declined',
    });
    await expect(service.confirm(7n, input)).rejects.toThrow('Card declined');
    expect(prisma.paymentOrder.updateMany).toHaveBeenLastCalledWith({
      where: { id: order.id, status: { not: 'paid' } },
      data: { status: 'failed', failure: 'Card declined' },
    });
    expect(prisma.creditTransaction.create).not.toHaveBeenCalled();
  });

  it('keeps the order open when the outcome is unknown', async () => {
    const { service, prisma, toss } = setup();
    prisma.paymentOrder.findUnique.mockResolvedValue(order);
    toss.confirm.mockResolvedValue({
      ok: false,
      refused: false,
      message: 'timeout',
    });
    expect((await service.confirm(7n, input)).status).toBe('pending');
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed' }) as unknown,
      }),
    );
  });
});

describe('CreditService', () => {
  it('charges the token price at the exchange rate, with no markup by default', () => {
    const plain = new CreditService(prismaMock() as never, config({}) as never);
    expect(plain.wonPerUsd).toBe(1450);
  });

  it('applies a markup only when one is set', async () => {
    const prisma = prismaMock();
    prisma.creditAccount.upsert.mockResolvedValue({ balanceMicro: -5n });
    const credits = new CreditService(
      prisma as never,
      config({ CREDIT_KRW_PER_USD: '1000', CREDIT_MARKUP: '1.5' }) as never,
    );
    expect(credits.wonPerUsd).toBe(1500);
    // $0.002 → ₩3
    expect(credits.priceMicro(0.002)).toBe(3n * MICRO);
    expect(credits.priceMicro(0)).toBe(0n);
    const balance = await credits.charge(7n, {
      model: 'openai/gpt-6-luna',
      inputTokens: 10,
      outputTokens: 2,
      costUsd: 0.002,
    });
    expect(balance).toBe(-5n);
    expect(prisma.creditAccount.upsert).toHaveBeenCalledWith({
      where: { userId: 7n },
      create: { userId: 7n, balanceMicro: -3n * MICRO },
      update: { balanceMicro: { decrement: 3n * MICRO } },
    });
    expect(prisma.creditTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'usage',
        amountMicro: -3n * MICRO,
        costUsdMicro: 2000n,
      }) as unknown,
    });
  });

  it('has no credit without an account', async () => {
    const prisma = prismaMock();
    prisma.creditAccount.findUnique.mockResolvedValue(null);
    const credits = new CreditService(prisma as never, config({}) as never);
    expect(await credits.hasCredit(7n)).toBe(false);
  });
});
