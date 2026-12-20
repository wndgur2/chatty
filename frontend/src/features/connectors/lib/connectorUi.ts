import type { ConnectorCategory } from '../../../types/api'

export const CATEGORY_LABELS: Record<ConnectorCategory, string> = {
  search: 'Search',
  knowledge: 'Knowledge',
  productivity: 'Productivity',
  developer: 'Developer',
  communication: 'Communication',
  business: 'Business',
  lifestyle: 'Everyday',
  design: 'Design',
}

export const CATEGORY_ORDER: ConnectorCategory[] = [
  'search',
  'knowledge',
  'productivity',
  'developer',
  'communication',
  'business',
  'lifestyle',
  'design',
]

/** Reads the message our API puts on errors, falling back to a generic one. */
export function apiErrorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  const data = (error as { response?: { data?: { message?: unknown } } })?.response?.data
  const message = data?.message
  if (Array.isArray(message)) return message.join(' ')
  if (typeof message === 'string' && message.trim()) return message
  return fallback
}
