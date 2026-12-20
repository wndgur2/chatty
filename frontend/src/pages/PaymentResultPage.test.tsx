import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PaymentResultPage from './PaymentResultPage'

const confirmPayment = vi.hoisted(() => vi.fn())
vi.mock('../api/billing', () => ({ confirmPayment }))

function renderAt(url: string, outcome: 'success' | 'fail') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <PaymentResultPage outcome={outcome} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PaymentResultPage', () => {
  beforeEach(() => {
    // A returned function would run as a teardown, so return nothing.
    confirmPayment.mockReset()
  })

  it('confirms the payment once and shows the new balance', async () => {
    confirmPayment.mockResolvedValue({ status: 'paid', creditWon: 10500, balanceWon: 12000 })
    renderAt('/credits/success?paymentKey=pk&orderId=chatty-1&amount=10000', 'success')
    expect(screen.getByText('Confirming your payment…')).toBeTruthy()
    expect(await screen.findByText('₩10,500 added')).toBeTruthy()
    expect(screen.getByText('Balance: ₩12,000')).toBeTruthy()
    expect(confirmPayment).toHaveBeenCalledTimes(1)
    expect(confirmPayment).toHaveBeenCalledWith({
      paymentKey: 'pk',
      orderId: 'chatty-1',
      amount: 10000,
    })
  })

  it('shows the server reason when confirming fails', async () => {
    confirmPayment.mockRejectedValue(
      Object.assign(new Error('400'), { response: { data: { message: 'Card declined' } } }),
    )
    renderAt('/credits/success?paymentKey=pk&orderId=chatty-1&amount=10000', 'success')
    expect(await screen.findByText('Card declined')).toBeTruthy()
  })

  it('shows why the payment window failed without confirming', () => {
    renderAt('/credits/fail?code=PAY_PROCESS_CANCELED&message=Cancelled%20by%20you', 'fail')
    expect(screen.getByText('Cancelled by you')).toBeTruthy()
    expect(confirmPayment).not.toHaveBeenCalled()
  })
})
