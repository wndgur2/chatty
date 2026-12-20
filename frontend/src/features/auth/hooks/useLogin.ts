import { useMutation } from '@tanstack/react-query'
import { login, loginWithGoogle, mergeGuestSession } from '../../../api/auth'
import type { GoogleLoginRequest, LoginRequest } from '../../../types/api'
import {
  clearGuestSession,
  getGuestAccessToken,
  setAccessToken,
  setCurrentUser,
} from '../../../shared/lib/auth'

export const useLogin = () => {
  return useMutation({
    mutationFn: (request: LoginRequest | GoogleLoginRequest) =>
      'credential' in request ? loginWithGoogle(request) : login(request),
    onSuccess: async (response) => {
      setAccessToken(response.accessToken)
      setCurrentUser(response.user)
      const guestToken = getGuestAccessToken()
      if (guestToken) {
        try {
          await mergeGuestSession(guestToken)
          clearGuestSession()
        } catch {
          // Merge is best-effort; member session is still valid.
        }
      }
    },
  })
}
