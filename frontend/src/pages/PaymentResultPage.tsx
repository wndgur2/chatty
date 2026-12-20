import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, XCircle } from 'lucide-react'
import { confirmPayment } from '../api/billing'
import { billingKeys } from '../features/billing/hooks/useBilling'
import { formatWon } from '../features/billing/lib/format'
import { ROUTES } from '../routes/paths'
import type { ConfirmPaymentResult } from '../types/api'

type State =
  | { kind: 'working' }
  | { kind: 'done'; result: ConfirmPaymentResult }
  | { kind: 'failed'; message: string }

function errorMessage(err: unknown): string {
  return (
    (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
    'The payment could not be confirmed.'
  )
}

/** Where Toss returns after the payment window: success or fail. */
export default function PaymentResultPage({ outcome }: { outcome: 'success' | 'fail' }) {
  const [params] = useSearchParams()
  const queryClient = useQueryClient()
  const paymentKey = params.get('paymentKey')
  const orderId = params.get('orderId')
  const amount = Number(params.get('amount'))
  const complete = Boolean(paymentKey && orderId && amount > 0)
  const [state, setState] = useState<State>(() =>
    outcome === 'fail'
      ? { kind: 'failed', message: params.get('message') ?? 'The payment was not completed.' }
      : complete
        ? { kind: 'working' }
        : { kind: 'failed', message: 'The payment details are missing.' },
  )
  const started = useRef(false)

  useEffect(() => {
    if (outcome !== 'success' || !complete || started.current) return
    started.current = true
    // Confirming twice is safe: the server adds the credit once.
    confirmPayment({ paymentKey: paymentKey!, orderId: orderId!, amount })
      .then((result) => setState({ kind: 'done', result }))
      .catch((err: unknown) => setState({ kind: 'failed', message: errorMessage(err) }))
      .finally(() => void queryClient.invalidateQueries({ queryKey: billingKeys.overview }))
  }, [outcome, complete, paymentKey, orderId, amount, queryClient])

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
      {state.kind === 'working' ? (
        <>
          <Loader2 className="h-10 w-10 text-brand-600 animate-spin" aria-hidden="true" />
          <h2 className="text-xl font-semibold text-gray-900">Confirming your payment…</h2>
        </>
      ) : state.kind === 'done' && state.result.status === 'paid' ? (
        <>
          <CheckCircle2 className="h-10 w-10 text-emerald-600" aria-hidden="true" />
          <h2 className="text-xl font-semibold text-gray-900">
            {formatWon(state.result.creditWon)} added
          </h2>
          <p className="text-gray-500">Balance: {formatWon(state.result.balanceWon)}</p>
        </>
      ) : state.kind === 'done' ? (
        <>
          <Loader2 className="h-10 w-10 text-gray-400" aria-hidden="true" />
          <h2 className="text-xl font-semibold text-gray-900">Still confirming</h2>
          <p className="text-gray-500 max-w-sm">
            The payment company has not answered yet. Reload this page in a minute; you will not be
            charged twice.
          </p>
        </>
      ) : (
        <>
          <XCircle className="h-10 w-10 text-red-500" aria-hidden="true" />
          <h2 className="text-xl font-semibold text-gray-900">Payment not completed</h2>
          <p className="text-gray-500 max-w-sm">{state.message}</p>
        </>
      )}
      <Link
        to={ROUTES.CREDITS}
        className="mt-2 text-sm font-medium text-brand-700 hover:text-brand-800"
      >
        Go to credits
      </Link>
    </div>
  )
}
