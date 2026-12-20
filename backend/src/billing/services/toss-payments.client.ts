import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const TOSS_CONFIRM_URL =
  'https://api.tosspayments.com/v1/payments/confirm';

export type TossPayment = {
  paymentKey: string;
  orderId: string;
  status: string;
  totalAmount: number;
  method?: string | null;
  approvedAt?: string | null;
};

export type TossConfirmResult =
  | { ok: true; payment: TossPayment }
  /** Toss refused the payment (4xx): it is not approved. */
  | { ok: false; refused: true; code: string; message: string }
  /** Network error or 5xx: the outcome is unknown, so retry later. */
  | { ok: false; refused: false; message: string };

/** Toss Payments: one-time card payments approved from the server. */
@Injectable()
export class TossPaymentsClient {
  readonly clientKey?: string;
  private readonly secretKey?: string;

  constructor(config: ConfigService) {
    this.clientKey = config.get<string>('TOSS_CLIENT_KEY')?.trim() || undefined;
    this.secretKey = config.get<string>('TOSS_SECRET_KEY')?.trim() || undefined;
  }

  get enabled(): boolean {
    return Boolean(this.clientKey && this.secretKey);
  }

  /** Whether these are test keys (no real money moves). */
  get testMode(): boolean {
    return Boolean(this.clientKey?.startsWith('test_'));
  }

  /**
   * Approves a payment the buyer authorized in the payment window. The order
   * id is the idempotency key, so a retry returns the first answer and never
   * charges twice.
   */
  async confirm(input: {
    paymentKey: string;
    orderId: string;
    amount: number;
  }): Promise<TossConfirmResult> {
    if (!this.secretKey)
      return {
        ok: false,
        refused: true,
        code: 'DISABLED',
        message: 'Payments are off.',
      };
    let res: Response;
    try {
      res = await fetch(TOSS_CONFIRM_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.secretKey}:`).toString('base64')}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': input.orderId,
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      return { ok: false, refused: false, message: (err as Error).message };
    }
    const body = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (res.ok) return { ok: true, payment: body as unknown as TossPayment };
    const message =
      typeof body.message === 'string' ? body.message : `HTTP ${res.status}`;
    if (res.status >= 500) return { ok: false, refused: false, message };
    return {
      ok: false,
      refused: true,
      code: typeof body.code === 'string' ? body.code : String(res.status),
      message,
    };
  }
}
