import type { BillingOverview, CheckoutOrder, ConfirmPaymentResult } from '../types/api'
import { apiClient } from './client'

export function getBilling(): Promise<BillingOverview> {
  return apiClient.get('/billing')
}

export function createCheckoutOrder(packId: string): Promise<CheckoutOrder> {
  return apiClient.post('/billing/orders', { packId })
}

export function confirmPayment(data: {
  paymentKey: string
  orderId: string
  amount: number
}): Promise<ConfirmPaymentResult> {
  return apiClient.post('/billing/confirm', data)
}
