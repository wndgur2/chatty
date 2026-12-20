import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreditService,
  MICRO,
  microToWon,
  type CreditTransactionView,
} from './credit.service';
import { TossPaymentsClient } from './toss-payments.client';

export type CreditPack = {
  id: string;
  /** What the buyer pays, in won. */
  priceWon: number;
  /** Credit added, in won: the same as the price (no bonus, no markup). */
  creditWon: number;
};

export const CREDIT_PACKS: CreditPack[] = [
  { id: 'won5000', priceWon: 5_000, creditWon: 5_000 },
  { id: 'won10000', priceWon: 10_000, creditWon: 10_000 },
  { id: 'won30000', priceWon: 30_000, creditWon: 30_000 },
];

export type BillingOverview = {
  balanceWon: number;
  /** Won charged per US dollar of provider cost. */
  wonPerUsd: number;
  packs: CreditPack[];
  payments: { enabled: boolean; testMode: boolean };
  transactions: CreditTransactionView[];
};

export type CheckoutOrder = {
  orderId: string;
  orderName: string;
  amount: number;
  clientKey: string;
  customerKey: string;
};

export type ConfirmResult = {
  status: 'paid' | 'pending';
  creditWon: number;
  balanceWon: number;
};

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credits: CreditService,
    private readonly toss: TossPaymentsClient,
  ) {}

  async overview(userId: bigint): Promise<BillingOverview> {
    const [balance, transactions] = await Promise.all([
      this.credits.balanceMicro(userId),
      this.credits.history(userId),
    ]);
    return {
      balanceWon: microToWon(balance),
      wonPerUsd: this.credits.wonPerUsd,
      packs: CREDIT_PACKS,
      payments: { enabled: this.toss.enabled, testMode: this.toss.testMode },
      transactions,
    };
  }

  async createOrder(userId: bigint, packId: string): Promise<CheckoutOrder> {
    if (!this.toss.enabled || !this.toss.clientKey)
      throw new ServiceUnavailableException(
        'Payments are not set up on this server.',
      );
    const pack = CREDIT_PACKS.find((p) => p.id === packId);
    if (!pack) throw new BadRequestException('Unknown credit pack.');
    const orderId = `chatty-${randomBytes(12).toString('hex')}`;
    await this.prisma.paymentOrder.create({
      data: {
        id: orderId,
        userId,
        packId: pack.id,
        amountKrw: pack.priceWon,
        creditMicro: BigInt(pack.creditWon) * MICRO,
      },
    });
    return {
      orderId,
      orderName: `Chatty credit ₩${pack.creditWon.toLocaleString('en-US')}`,
      amount: pack.priceWon,
      clientKey: this.toss.clientKey,
      customerKey: this.customerKey(userId),
    };
  }

  /**
   * Approves a payment the buyer authorized and adds the credit once. Safe to
   * call again for the same order (page refresh, double click, retry).
   */
  async confirm(
    userId: bigint,
    input: { paymentKey: string; orderId: string; amount: number },
  ): Promise<ConfirmResult> {
    const order = await this.prisma.paymentOrder.findUnique({
      where: { id: input.orderId },
    });
    if (!order || order.userId !== userId)
      throw new NotFoundException('Order not found.');
    if (order.status === 'paid')
      return this.paidResult(userId, order.creditMicro);
    if (order.status === 'failed')
      throw new BadRequestException(order.failure ?? 'Payment failed.');
    if (input.amount !== order.amountKrw) {
      await this.fail(order.id, 'The amount does not match the order.');
      throw new BadRequestException('The amount does not match the order.');
    }
    if (order.paymentKey && order.paymentKey !== input.paymentKey)
      throw new ConflictException('This order is paid with another payment.');

    await this.prisma.paymentOrder.updateMany({
      where: { id: order.id, status: { in: ['pending', 'confirming'] } },
      data: { status: 'confirming', paymentKey: input.paymentKey },
    });

    const result = await this.toss.confirm({
      paymentKey: input.paymentKey,
      orderId: order.id,
      amount: order.amountKrw,
    });
    if (!result.ok) {
      if (!result.refused) {
        // Unknown outcome: keep the order open so a retry can finish it.
        this.logger.warn(
          `Toss confirm for ${order.id} unclear: ${result.message}`,
        );
        return {
          status: 'pending',
          creditWon: microToWon(order.creditMicro),
          balanceWon: microToWon(await this.credits.balanceMicro(userId)),
        };
      }
      await this.fail(order.id, result.message);
      throw new BadRequestException(result.message);
    }
    const payment = result.payment;
    if (payment.status !== 'DONE' || payment.totalAmount !== order.amountKrw) {
      const reason = `Payment is ${payment.status} for ₩${payment.totalAmount}.`;
      await this.fail(order.id, reason);
      throw new BadRequestException(reason);
    }

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.paymentOrder.updateMany({
        where: { id: order.id, status: { not: 'paid' } },
        data: {
          status: 'paid',
          paidAt: new Date(),
          method: payment.method?.slice(0, 32) ?? null,
          failure: null,
        },
      });
      if (count !== 1) return; // Another request already added the credit.
      const account = await tx.creditAccount.upsert({
        where: { userId },
        create: { userId, balanceMicro: order.creditMicro },
        update: { balanceMicro: { increment: order.creditMicro } },
      });
      await tx.creditTransaction.create({
        data: {
          userId,
          kind: 'purchase',
          amountMicro: order.creditMicro,
          balanceAfterMicro: account.balanceMicro,
          orderId: order.id,
        },
      });
    });
    return this.paidResult(userId, order.creditMicro);
  }

  /** Stable per user and not guessable, as Toss asks. */
  private customerKey(userId: bigint): string {
    const digest = createHmac('sha256', `${this.toss.clientKey}:customer`)
      .update(userId.toString())
      .digest('hex');
    return `cus_${digest.slice(0, 40)}`;
  }

  private async paidResult(
    userId: bigint,
    creditMicro: bigint,
  ): Promise<ConfirmResult> {
    return {
      status: 'paid',
      creditWon: microToWon(creditMicro),
      balanceWon: microToWon(await this.credits.balanceMicro(userId)),
    };
  }

  private async fail(orderId: string, reason: string) {
    await this.prisma.paymentOrder.updateMany({
      where: { id: orderId, status: { not: 'paid' } },
      data: { status: 'failed', failure: reason.slice(0, 255) },
    });
  }
}
