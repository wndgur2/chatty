import { act, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LoginModal from './LoginModal'

const getAuthConfig = vi.hoisted(() => vi.fn())
const mutateAsync = vi.hoisted(() => vi.fn())
const google = vi.hoisted(() => ({ initialize: vi.fn(), renderButton: vi.fn() }))

vi.mock('../../../api/auth', () => ({ getAuthConfig }))
vi.mock('../hooks/useLogin', () => ({
  useLogin: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('../lib/googleSignIn', () => ({ loadGoogleSignIn: () => Promise.resolve(google) }))

function renderModal(onClose = vi.fn(), onSuccess = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginModal isOpen onClose={onClose} onSuccess={onSuccess} />
    </QueryClientProvider>,
  )
  return { onClose, onSuccess }
}

describe('LoginModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('signs in with Google and hides the username form when it is off', async () => {
    getAuthConfig.mockResolvedValue({ googleClientId: 'cid', usernameLogin: false })
    mutateAsync.mockResolvedValue({})
    const { onClose, onSuccess } = renderModal()

    await waitFor(() => expect(google.renderButton).toHaveBeenCalled())
    expect(google.initialize).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'cid' }))
    expect(screen.queryByLabelText('Username')).toBeNull()

    const { callback } = google.initialize.mock.calls[0][0] as {
      callback: (r: { credential: string }) => void
    }
    await act(async () => callback({ credential: 'id-token' }))
    expect(mutateAsync).toHaveBeenCalledWith({ credential: 'id-token' })
    expect(onSuccess).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('shows why Google sign-in failed', async () => {
    getAuthConfig.mockResolvedValue({ googleClientId: 'cid', usernameLogin: false })
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('401'), {
        response: { data: { message: 'Google sign-in failed.' } },
      }),
    )
    renderModal()
    await waitFor(() => expect(google.initialize).toHaveBeenCalled())
    const { callback } = google.initialize.mock.calls[0][0] as {
      callback: (r: { credential: string }) => void
    }
    await act(async () => callback({ credential: 'bad' }))
    expect(await screen.findByText('Google sign-in failed.')).toBeTruthy()
  })

  it('keeps the username form without Google', async () => {
    getAuthConfig.mockResolvedValue({ googleClientId: null, usernameLogin: true })
    renderModal()
    expect(await screen.findByLabelText('Username')).toBeTruthy()
    expect(google.renderButton).not.toHaveBeenCalled()
  })
})
