import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

let lastInit: { callback: (r: { credential: string }) => void }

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

    lastInit = google.initialize.mock.calls[0][0] as typeof lastInit
    const { callback } = lastInit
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
    // Google is set up once per page, so later opens reuse the first callback.
    await waitFor(() => expect(google.renderButton).toHaveBeenCalled())
    expect(google.initialize).not.toHaveBeenCalled()
    const { callback } = google.initialize.mock.calls[0]?.[0] ?? lastInit
    await act(async () => callback({ credential: 'bad' }))
    expect(await screen.findByText('Google sign-in failed.')).toBeTruthy()
  })

  it('keeps the username form without Google', async () => {
    getAuthConfig.mockResolvedValue({ googleClientId: null, usernameLogin: true })
    renderModal()
    expect(await screen.findByLabelText('Username')).toBeTruthy()
    expect(google.renderButton).not.toHaveBeenCalled()
  })

  it('offers a retry instead of guessing when the options do not load', async () => {
    getAuthConfig.mockRejectedValue(new Error('down'))
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <LoginModal isOpen onClose={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByText('Loading sign-in options…')).toBeTruthy()
    expect(await screen.findByText('Could not load sign-in options.')).toBeTruthy()
    expect(screen.queryByLabelText('Username')).toBeNull()
  })

  it('shows a readable fallback for raw server errors', async () => {
    getAuthConfig.mockResolvedValue({ googleClientId: null, usernameLogin: true })
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('500'), { response: { data: { message: 'Unexpected error' } } }),
    )
    renderModal()
    const input = await screen.findByLabelText('Username')
    fireEvent.change(input, { target: { value: 'sam' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Login failed. Please try again.')).toBeTruthy()
  })
})
