import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestQueryClient } from '../../../test/utils/createTestQueryClient'
import type { Connector } from '../../../types/api'
import ChatroomConnectorsModal from './ChatroomConnectorsModal'

const api = vi.hoisted(() => ({
  getConnectors: vi.fn(),
  getChatroomConnectors: vi.fn(),
  updateChatroomConnectors: vi.fn(),
  connectConnector: vi.fn(),
  disconnectConnector: vi.fn(),
  startConnectorOAuth: vi.fn(),
}))

vi.mock('../../../api/connectors', () => api)

function connector(overrides: Partial<Connector>): Connector {
  return {
    id: 'x',
    name: 'X',
    category: 'search',
    description: 'desc',
    docsUrl: 'https://example.com',
    requiresCredentials: false,
    authType: 'none',
    preFields: [],
    connectedVia: null,
    account: null,
    hasWriteTools: false,
    authFields: [],
    tools: [],
    connected: false,
    needsReconnect: false,
    connectedAt: null,
    values: {},
    ...overrides,
  }
}

const CATALOG = [
  connector({ id: 'weather', name: 'Weather', category: 'lifestyle', description: 'Forecasts' }),
  connector({
    id: 'github',
    name: 'GitHub',
    category: 'developer',
    requiresCredentials: true,
    authType: 'oauth',
    hasWriteTools: true,
    authFields: [{ key: 'token', label: 'Personal access token', secret: true }],
  }),
  connector({
    id: 'slack',
    name: 'Slack',
    category: 'communication',
    requiresCredentials: true,
    authType: 'oauth',
    hasWriteTools: true,
    connected: true,
    connectedVia: 'oauth',
    account: 'Acme',
    authFields: [{ key: 'token', label: 'Token', secret: true }],
  }),
  connector({
    id: 'tmdb',
    name: 'TMDB',
    category: 'lifestyle',
    requiresCredentials: true,
    authType: 'key',
    authFields: [{ key: 'token', label: 'API read access token', secret: true }],
  }),
]

function renderModal() {
  const client = createTestQueryClient()
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <ChatroomConnectorsModal chatroomId={7} isOpen onClose={onClose} />
    </QueryClientProvider>,
  )
  return { onClose }
}

/** A popup window the test controls. */
function fakePopup() {
  const popup = {
    closed: false,
    close: vi.fn(() => {
      popup.closed = true
    }),
    location: { href: '' },
    document: { title: '', body: { style: { cssText: '' }, textContent: '' } },
  }
  return popup
}

function postFromPopup(origin: string, data: Record<string, unknown>) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { origin, data: { source: 'chatty-connector', ...data } }),
    )
  })
}

describe('ChatroomConnectorsModal', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    api.getConnectors.mockResolvedValue({ credentialsEnabled: true, connectors: CATALOG })
    api.getChatroomConnectors.mockResolvedValue({
      connectors: [{ connectorId: 'slack', name: 'Slack', allowWrite: false, ready: true }],
    })
    api.updateChatroomConnectors.mockImplementation(({ connectors }) =>
      Promise.resolve({ connectors }),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows apps with icons, grouped by category, with their state', async () => {
    renderModal()

    expect(await screen.findByText('Weather')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Developer' })).toBeTruthy()
    expect(screen.getByTestId('connector-icon-github')).toBeTruthy()
    expect(screen.getByText('Connected as Acme')).toBeTruthy()
    expect((screen.getByLabelText('Use Slack') as HTMLInputElement).checked).toBe(true)
    // A service that needs an account shows Connect instead of a switch.
    expect(screen.queryByLabelText('Use GitHub')).toBeNull()
    const github = screen.getByText('GitHub').closest('li')!
    expect(within(github).getByRole('button', { name: 'Connect' })).toBeTruthy()
  })

  it('saves the selection with write access only where allowed', async () => {
    const user = userEvent.setup()
    const { onClose } = renderModal()

    await user.click(await screen.findByLabelText('Use Weather'))
    await user.click(screen.getByLabelText('Allow actions in Slack'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api.updateChatroomConnectors).toHaveBeenCalled())
    expect(api.updateChatroomConnectors.mock.calls[0][0]).toEqual({
      chatroomId: 7,
      connectors: [
        { connectorId: 'slack', allowWrite: true },
        { connectorId: 'weather', allowWrite: false },
      ],
    })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('filters by search text and by category', async () => {
    const user = userEvent.setup()
    renderModal()

    await user.type(await screen.findByLabelText('Search connectors'), 'git')
    expect(screen.getByText('GitHub')).toBeTruthy()
    expect(screen.queryByText('Weather')).toBeNull()

    await user.clear(screen.getByLabelText('Search connectors'))
    await user.click(screen.getByRole('button', { name: 'Connected' }))
    expect(screen.getByText('Slack')).toBeTruthy()
    expect(screen.queryByText('GitHub')).toBeNull()
  })

  it('signs in through a popup and turns the app on', async () => {
    const user = userEvent.setup()
    const popup = fakePopup()
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    api.startConnectorOAuth.mockResolvedValue({
      url: 'https://github.com/login/oauth/authorize?x',
    })
    renderModal()

    const github = (await screen.findByText('GitHub')).closest('li')!
    await user.click(within(github).getByRole('button', { name: 'Connect' }))

    await waitFor(() =>
      expect(popup.location.href).toBe('https://github.com/login/oauth/authorize?x'),
    )
    expect(api.startConnectorOAuth.mock.calls[0][0]).toEqual({
      connectorId: 'github',
      fields: {},
    })
    expect(within(github).getByRole('button', { name: /Connecting/ })).toBeTruthy()

    api.getConnectors.mockResolvedValue({
      credentialsEnabled: true,
      connectors: CATALOG.map((c) =>
        c.id === 'github'
          ? { ...c, connected: true, connectedVia: 'oauth', account: 'octocat' }
          : c,
      ),
    })
    // Messages from other sites are ignored.
    postFromPopup('https://evil.example', { ok: true, connectorId: 'github' })
    expect(within(github).getByRole('button', { name: /Connecting/ })).toBeTruthy()

    postFromPopup(window.location.origin, {
      ok: true,
      connectorId: 'github',
      account: 'octocat',
    })

    expect(await screen.findByText('Connected as octocat')).toBeTruthy()
    expect((screen.getByLabelText('Use GitHub') as HTMLInputElement).checked).toBe(true)
  })

  it('explains a blocked popup', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'open').mockReturnValue(null)
    renderModal()

    const github = (await screen.findByText('GitHub')).closest('li')!
    await user.click(within(github).getByRole('button', { name: 'Connect' }))

    expect((await within(github).findByRole('alert')).textContent).toMatch(/blocked/)
    expect(api.startConnectorOAuth).not.toHaveBeenCalled()
  })

  it('shows a sign-in failure reported by the popup', async () => {
    const user = userEvent.setup()
    const popup = fakePopup()
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    api.startConnectorOAuth.mockResolvedValue({ url: 'https://github.com/x' })
    renderModal()

    const github = (await screen.findByText('GitHub')).closest('li')!
    await user.click(within(github).getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(popup.location.href).toBe('https://github.com/x'))
    postFromPopup(window.location.origin, {
      ok: false,
      connectorId: 'github',
      error: 'Access was not granted.',
    })

    expect((await within(github).findByRole('alert')).textContent).toBe('Access was not granted.')
  })

  it('connects a key-only service from its row', async () => {
    const user = userEvent.setup()
    api.connectConnector.mockResolvedValue(CATALOG[3])
    renderModal()

    const tmdb = (await screen.findByText('TMDB')).closest('li')!
    await user.click(within(tmdb).getByRole('button', { name: 'Connect' }))
    const form = screen.getByRole('form', { name: 'TMDB credentials' })
    await user.type(within(form).getByLabelText('API read access token'), 'tok_1')
    await user.click(within(form).getByRole('button', { name: 'Connect' }))

    await waitFor(() => expect(api.connectConnector).toHaveBeenCalled())
    expect(api.connectConnector.mock.calls[0][0]).toEqual({
      connectorId: 'tmdb',
      credentials: { token: 'tok_1' },
    })
  })

  it('manages and disconnects a connected app', async () => {
    const user = userEvent.setup()
    api.disconnectConnector.mockResolvedValue({ success: true })
    renderModal()

    await user.click(await screen.findByRole('button', { name: 'Manage Slack' }))
    const panel = screen.getByRole('group', { name: 'Slack connection' })
    expect(within(panel).getByText('Slack sign-in')).toBeTruthy()
    await user.click(within(panel).getByRole('button', { name: 'Disconnect' }))

    await waitFor(() => expect(api.disconnectConnector).toHaveBeenCalled())
    expect(api.disconnectConnector.mock.calls[0][0]).toBe('slack')
  })

  it('explains when the server cannot store sign-ins', async () => {
    api.getConnectors.mockResolvedValue({ credentialsEnabled: false, connectors: CATALOG })
    renderModal()

    expect(await screen.findByText(/cannot store sign-ins/)).toBeTruthy()
  })

  it('keeps toggles locked while the room selection has not loaded', async () => {
    api.getChatroomConnectors.mockReturnValue(new Promise(() => {}))
    renderModal()

    const weather = (await screen.findByLabelText('Use Weather')) as HTMLInputElement
    expect(weather.disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('asks to reconnect when the saved sign-in can no longer be read', async () => {
    api.getConnectors.mockResolvedValue({
      credentialsEnabled: true,
      connectors: CATALOG.map((c) => (c.id === 'slack' ? { ...c, needsReconnect: true } : c)),
    })
    api.getChatroomConnectors.mockResolvedValue({ connectors: [] })
    renderModal()

    expect(await screen.findByText('Reconnect needed')).toBeTruthy()
    expect(screen.queryByLabelText('Use Slack')).toBeNull()
    const slack = screen.getByText('Slack').closest('li')!
    expect(within(slack).getByRole('button', { name: 'Reconnect' })).toBeTruthy()
  })

  it('lets an app that lost its connection be turned off in this chat', async () => {
    const user = userEvent.setup()
    api.getChatroomConnectors.mockResolvedValue({
      connectors: [{ connectorId: 'github', name: 'GitHub', allowWrite: true, ready: false }],
    })
    renderModal()

    expect(await screen.findByText(/On in this chat, but not connected/)).toBeTruthy()
    await user.click(screen.getByLabelText('Use GitHub'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api.updateChatroomConnectors).toHaveBeenCalled())
    expect(api.updateChatroomConnectors.mock.calls[0][0].connectors).toEqual([])
  })
})
