import { useActionState, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLogin } from '../hooks/useLogin'
import { getAuthConfig } from '../../../api/auth'
import { loadGoogleSignIn } from '../lib/googleSignIn'
import Modal from '../../../shared/ui/Modal'
import ModalFooter from '../../../shared/ui/ModalFooter'
import Input from '../../../shared/ui/Input'
import Button from '../../../shared/ui/Button'

type LoginModalProps = {
  isOpen: boolean
  onClose: () => void
  onSuccess?: () => void
}

function serverMessage(err: unknown): string | undefined {
  return (err as { response?: { data?: { message?: string } } })?.response?.data?.message
}

export default function LoginModal({ isOpen, onClose, onSuccess }: LoginModalProps) {
  const loginMutation = useLogin()
  const [username, setUsername] = useState('')
  const [googleError, setGoogleError] = useState('')
  const googleButton = useRef<HTMLDivElement>(null)
  const { data: config, isLoading: configLoading } = useQuery({
    queryKey: ['auth-config'],
    queryFn: getAuthConfig,
    enabled: isOpen,
    staleTime: 5 * 60_000,
  })
  const googleClientId = config?.googleClientId ?? null
  // Until the server answers, assume the old username form so nothing breaks.
  const usernameLogin = config ? config.usernameLogin : !configLoading

  // Keep the latest handlers for Google's callback without re-rendering its button.
  const handlers = useRef({ loginMutation, onSuccess, onClose })
  useEffect(() => {
    handlers.current = { loginMutation, onSuccess, onClose }
  })

  useEffect(() => {
    if (!isOpen || !googleClientId) return
    let cancelled = false
    loadGoogleSignIn()
      .then((google) => {
        if (cancelled || !googleButton.current) return
        google.initialize({
          client_id: googleClientId,
          ux_mode: 'popup',
          callback: ({ credential }) => {
            if (!credential) return
            const { loginMutation: mutation } = handlers.current
            setGoogleError('')
            mutation
              .mutateAsync({ credential })
              .then(() => {
                handlers.current.onSuccess?.()
                handlers.current.onClose()
              })
              .catch((err: unknown) =>
                setGoogleError(serverMessage(err) ?? 'Google sign-in failed. Please try again.'),
              )
          },
        })
        google.renderButton(googleButton.current, {
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          width: 320,
        })
      })
      .catch((err: Error) => {
        if (!cancelled) setGoogleError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [isOpen, googleClientId])

  const [loginState, submitLogin, isSubmitting] = useActionState(
    async (_: { error: string }, formData: FormData) => {
      const trimmed = String(formData.get('username') ?? '').trim()
      if (!trimmed) {
        return { error: 'Username is required.' }
      }

      try {
        await loginMutation.mutateAsync({ username: trimmed })
        setUsername('')
        onSuccess?.()
        onClose()
        return { error: '' }
      } catch (err) {
        return { error: serverMessage(err) ?? 'Login failed. Please try again.' }
      }
    },
    { error: '' },
  )
  const isBusy = isSubmitting || loginMutation.isPending

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Sign in">
      <p className="text-sm text-gray-600">
        Save your chatrooms across devices. Your current guest session will be merged into this
        account.
      </p>
      {googleClientId ? (
        <div className="flex flex-col items-center gap-2">
          <div ref={googleButton} className="min-h-[44px]" data-testid="google-signin" />
          {googleError ? (
            <p role="alert" className="text-sm text-red-600">
              {googleError}
            </p>
          ) : null}
        </div>
      ) : null}
      {googleClientId && usernameLogin ? (
        <div className="flex items-center gap-3 text-xs text-gray-400">
          <span className="h-px flex-1 bg-gray-200" />
          or
          <span className="h-px flex-1 bg-gray-200" />
        </div>
      ) : null}
      {usernameLogin ? (
        <form action={submitLogin} className="flex flex-col gap-4">
          <div>
            <label
              htmlFor="login-modal-username"
              className="block text-sm font-medium text-gray-700 mb-1"
            >
              Username
            </label>
            <Input
              id="login-modal-username"
              name="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="my-username"
              autoComplete="username"
              error={loginState.error}
              disabled={isBusy}
            />
          </div>
          <ModalFooter className="w-full">
            <Button type="button" variant="secondary" onClick={onClose} disabled={isBusy}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!username.trim() || isBusy}>
              {isBusy ? 'Signing in…' : 'Sign in'}
            </Button>
          </ModalFooter>
        </form>
      ) : (
        <ModalFooter className="w-full">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </ModalFooter>
      )}
    </Modal>
  )
}
