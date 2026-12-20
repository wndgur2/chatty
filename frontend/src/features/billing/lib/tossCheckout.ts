import type { CheckoutOrder } from '../../../types/api'

const SDK_URL = 'https://js.tosspayments.com/v2/standard'

type TossPaymentsFactory = (clientKey: string) => {
  payment: (opts: { customerKey: string }) => {
    requestPayment: (opts: Record<string, unknown>) => Promise<void>
  }
}

declare global {
  interface Window {
    TossPayments?: TossPaymentsFactory
  }
}

let loading: Promise<TossPaymentsFactory> | undefined

function loadSdk(): Promise<TossPaymentsFactory> {
  if (window.TossPayments) return Promise.resolve(window.TossPayments)
  loading ??= new Promise<TossPaymentsFactory>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SDK_URL
    script.async = true
    script.onload = () =>
      window.TossPayments
        ? resolve(window.TossPayments)
        : reject(new Error('The payment window did not load.'))
    script.onerror = () => {
      loading = undefined
      reject(new Error('The payment window did not load. Check your connection.'))
    }
    document.head.appendChild(script)
  })
  return loading
}

/** Opens the Toss card payment window; it returns to /credits/success or /fail. */
export async function openCheckout(order: CheckoutOrder): Promise<void> {
  const TossPayments = await loadSdk()
  const payment = TossPayments(order.clientKey).payment({ customerKey: order.customerKey })
  const origin = window.location.origin
  await payment.requestPayment({
    method: 'CARD',
    amount: { currency: 'KRW', value: order.amount },
    orderId: order.orderId,
    orderName: order.orderName,
    successUrl: `${origin}/credits/success`,
    failUrl: `${origin}/credits/fail`,
  })
}
