import { useState } from 'react'
import { Link } from 'react-router'
import { useMutation } from '@tanstack/react-query'
import { Coins, Sparkles } from 'lucide-react'
import Button from '../shared/ui/Button'
import { createCheckoutOrder } from '../api/billing'
import { useBilling } from '../features/billing/hooks/useBilling'
import { openCheckout } from '../features/billing/lib/tossCheckout'
import { formatWon, TYPICAL_REPLY_TOKENS } from '../features/billing/lib/format'
import { useAuthStore } from '../shared/stores/authStore'
import { ROUTES } from '../routes/paths'
import type { CreditTransaction } from '../types/api'

function describe(tx: CreditTransaction): string {
  if (tx.kind === 'purchase') return 'Credit purchase'
  if (tx.kind === 'grant') return 'Credit added'
  if (tx.kind === 'refund') return 'Refund'
  const model = tx.model?.split('/').pop() ?? 'Paid model'
  const tokens =
    tx.inputTokens !== null && tx.outputTokens !== null
      ? ` · ${tx.inputTokens.toLocaleString('en-US')} in / ${tx.outputTokens.toLocaleString('en-US')} out tokens`
      : ''
  return `${model}${tokens}`
}

export default function CreditsPage() {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken))
  const { data, isLoading, isError } = useBilling()
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const checkout = useMutation({
    mutationFn: async (packId: string) => openCheckout(await createCheckoutOrder(packId)),
    onError: (err: unknown) => {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        (err as Error)?.message
      // Closing the payment window is not an error worth showing.
      if (!/cancel/i.test(message ?? '')) setCheckoutError(message ?? 'Payment did not start.')
    },
  })

  if (!signedIn) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <Coins className="h-10 w-10 text-gray-400 mb-4" aria-hidden="true" />
        <h2 className="text-2xl font-bold text-gray-900 mb-2">Credits</h2>
        <p className="text-gray-500 max-w-md">
          Sign in to buy credits for paid models from OpenAI, Anthropic and Google.
        </p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-2xl mx-auto px-4 py-8 flex flex-col gap-6">
        <section className="rounded-2xl bg-white border border-gray-200 p-6 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-medium text-gray-500">
            <Coins className="h-4 w-4" aria-hidden="true" />
            Credit balance
          </div>
          <p className="mt-2 text-4xl font-bold tracking-tight text-gray-900" aria-live="polite">
            {isLoading ? '…' : isError ? '—' : formatWon(data?.balanceWon ?? 0)}
          </p>
          <p className="mt-2 text-sm text-gray-500">
            Paid models use credit for each reply, by the tokens they read and write. Free models
            cost nothing. When credit runs out, buddies answer with the free model.
          </p>
        </section>

        <section>
          <h2 className="text-sm font-semibold text-gray-900 mb-3">Add credit</h2>
          {data?.payments.testMode ? (
            <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Test mode: no real money is charged.
            </p>
          ) : null}
          {data && !data.payments.enabled ? (
            <p className="mb-3 rounded-lg bg-gray-100 px-3 py-2 text-xs text-gray-600">
              Payments are not set up on this server yet.
            </p>
          ) : null}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(data?.packs ?? []).map((pack) => {
              const bonus = pack.creditWon - pack.priceWon
              return (
                <div
                  key={pack.id}
                  className="rounded-xl border border-gray-200 bg-white p-4 flex flex-col gap-3"
                >
                  <div>
                    <p className="text-lg font-semibold text-gray-900">
                      {formatWon(pack.creditWon)}
                    </p>
                    <p className="text-xs text-gray-500 h-4">
                      {bonus > 0 ? (
                        <span className="inline-flex items-center gap-1 text-brand-700">
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          {formatWon(bonus)} bonus
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={!data?.payments.enabled || checkout.isPending}
                    onClick={() => {
                      setCheckoutError(null)
                      checkout.mutate(pack.id)
                    }}
                  >
                    Pay {formatWon(pack.priceWon)}
                  </Button>
                </div>
              )
            })}
          </div>
          {checkoutError ? (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {checkoutError}
            </p>
          ) : null}
          <p className="mt-3 text-xs text-gray-500">
            Card payments by Toss Payments. A typical reply reads about{' '}
            {TYPICAL_REPLY_TOKENS.input.toLocaleString('en-US')} tokens and writes about{' '}
            {TYPICAL_REPLY_TOKENS.output.toLocaleString('en-US')}; the model menu shows what that
            costs for each model.
          </p>
        </section>

        <section>
          <h2 className="text-sm font-semibold text-gray-900 mb-3">History</h2>
          {data?.transactions.length ? (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
              {data.transactions.map((tx) => (
                <li key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm text-gray-900 truncate">{describe(tx)}</p>
                    <p className="text-xs text-gray-500">
                      {new Date(tx.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-sm font-medium ${tx.amountWon >= 0 ? 'text-emerald-600' : 'text-gray-900'}`}
                    >
                      {tx.amountWon >= 0 ? '+' : ''}
                      {formatWon(tx.amountWon)}
                    </p>
                    <p className="text-xs text-gray-500">{formatWon(tx.balanceAfterWon)}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-gray-500">
              No credit used yet. Pick a paid model in a buddy&apos;s settings to start.
            </p>
          )}
        </section>

        <Link to={ROUTES.HOME} className="text-sm text-gray-500 hover:text-gray-700 self-start">
          ← Back to chats
        </Link>
      </div>
    </div>
  )
}
