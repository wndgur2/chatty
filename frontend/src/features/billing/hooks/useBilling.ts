import { useQuery } from '@tanstack/react-query'
import { getBilling } from '../../../api/billing'
import { useAuthStore } from '../../../shared/stores/authStore'

export const billingKeys = { overview: ['billing'] as const }

/** Credit balance, packs and history; only for signed-in users. */
export function useBilling() {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken))
  return useQuery({
    queryKey: billingKeys.overview,
    queryFn: getBilling,
    enabled: signedIn,
    staleTime: 15_000,
  })
}
