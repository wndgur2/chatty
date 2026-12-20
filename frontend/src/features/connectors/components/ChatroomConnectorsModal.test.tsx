import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestQueryClient } from '../../../test/utils/createTestQueryClient'
import type { Connector } from '../../../types/api'
import ChatroomConnectorsModal from './ChatroomConnectorsModal'

const api = vi.hoisted(() => ({
  getConnectors: vi.fn(),
  getChatroomConnectors: vi.fn(),
  updateChatroomConnectors: vi.fn(),
  connectConnector: vi.fn(),
  disconnectConnector: vi.fn(),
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
    hasWriteTools: true,
    authFields: [{ key: 'token', label: 'Personal access token', secret: true }],
  }),
  connector({
    id: 'slack',
    name: 'Slack',
    category: 'communication',
    requiresCredentials: true,
    hasWriteTools: true,
    connected: true,
    needsReconnect: false,
    authFields: [{ key: 'token', label: 'Bot token', secret: true }],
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

  it('shows connectors grouped by category with their status', async () => {
    renderModal()

    expect(await screen.findByText('Weather')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Developer' })).toBeTruthy()
    expect(screen.getByText('No key needed')).toBeTruthy()
    expect(screen.getByText('Not connected')).toBeTruthy()
    expect((screen.getByLabelText('Use Slack') as HTMLInputElement).checked).toBe(true)
    // A service that needs a key cannot be turned on before it is connected.
    expect((screen.getByLabelText('Use GitHub') as HTMLInputElement).disabled).toBe(true)
  })

  it('saves the selection with write access only where allowed', async () => {
    const user = userEvent.setup()
    const { onClose } = renderModal()

    await user.click(await screen.findByLabelText('Use Weather'))
    await user.click(screen.getByLabelText(/Allow actions/))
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

  it('filters by search text', async () => {
    const user = userEvent.setup()
    renderModal()
    await screen.findByText('Weather')

    await user.type(screen.getByLabelText('Search connectors'), 'git')

    expect(screen.getByText('GitHub')).toBeTruthy()
    expect(screen.queryByText('Weather')).toBeNull()
  })

  it('connects a service from its row', async () => {
    const user = userEvent.setup()
    api.connectConnector.mockResolvedValue({})
    renderModal()

    const row = (await screen.findByText('GitHub')).closest('li')!
    await user.click(within(row).getByRole('button', { name: /Connect/ }))
    await user.type(within(row).getByLabelText('Personal access token'), 'ghp_123')
    const form = within(row).getByRole('form', { name: 'GitHub credentials' })
    await user.click(within(form).getByRole('button', { name: 'Connect' }))

    await waitFor(() => expect(api.connectConnector).toHaveBeenCalled())
    expect(api.connectConnector.mock.calls[0][0]).toEqual({
      connectorId: 'github',
      credentials: { token: 'ghp_123' },
    })
  })

  it('explains when the server cannot store keys', async () => {
    api.getConnectors.mockResolvedValue({ credentialsEnabled: false, connectors: CATALOG })
    renderModal()

    expect(await screen.findByText(/cannot store keys/)).toBeTruthy()
  })

  it('keeps toggles locked while the room selection has not loaded', async () => {
    api.getChatroomConnectors.mockReturnValue(new Promise(() => {}))
    renderModal()

    const weather = (await screen.findByLabelText('Use Weather')) as HTMLInputElement
    expect(weather.disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('asks to reconnect when the saved key can no longer be read', async () => {
    api.getConnectors.mockResolvedValue({
      credentialsEnabled: true,
      connectors: CATALOG.map((c) =>
        c.id === 'slack' ? { ...c, connected: true, needsReconnect: true } : c,
      ),
    })
    api.getChatroomConnectors.mockResolvedValue({ connectors: [] })
    renderModal()

    expect(await screen.findByText('Reconnect needed')).toBeTruthy()
    expect((screen.getByLabelText('Use Slack') as HTMLInputElement).disabled).toBe(true)
  })
})
