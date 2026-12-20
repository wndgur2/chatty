import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getMessagesQueryKey } from '../queryKeys'
import type { Message } from '../../../types/api'
import { useWebSocketStream } from './useWebSocketStream'

type SocketEventHandler = (payload?: unknown) => void

interface MockSocket {
  connected: boolean
  handlers: Record<string, SocketEventHandler>
  anyHandler: ((eventName: string, ...args: unknown[]) => void) | null
  on: (event: string, handler: SocketEventHandler) => void
  onAny: (handler: (eventName: string, ...args: unknown[]) => void) => void
  offAny: ReturnType<typeof vi.fn>
  off: ReturnType<typeof vi.fn>
  emit: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}

const mockSocket: MockSocket = {
  connected: false,
  handlers: {},
  anyHandler: null,
  on(event, handler) {
    this.handlers[event] = handler
  },
  onAny(handler) {
    this.anyHandler = handler
  },
  offAny: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
  disconnect: vi.fn(),
}

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}))

function createWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

describe('useWebSocketStream', () => {
  beforeEach(() => {
    mockSocket.connected = false
    mockSocket.handlers = {}
    mockSocket.anyHandler = null
    mockSocket.emit.mockClear()
    mockSocket.offAny.mockClear()
    mockSocket.off.mockClear()
    mockSocket.disconnect.mockClear()
  })

  it('joins room on socket connect and keeps latest cumulative stream chunk', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    const { result } = renderHook(() => useWebSocketStream(7), {
      wrapper: createWrapper(queryClient),
    })

    await waitFor(() => {
      expect(mockSocket.handlers.connect).toBeTypeOf('function')
    })

    act(() => {
      mockSocket.handlers.connect()
    })

    expect(mockSocket.emit).toHaveBeenCalledWith('joinRoom', { chatroomId: 7 })

    act(() => {
      mockSocket.handlers.ai_message_chunk({ chatroomId: 7, chunk: 'Hello ' })
      mockSocket.handlers.ai_message_chunk({ chatroomId: 7, chunk: 'Hello world' })
    })

    expect(result.current.streamingContent).toBe('Hello world')
    expect(result.current.isTyping).toBe(false)
  })

  it('stores completed ai message in query cache', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const chatroomId = 12
    const queryKey = getMessagesQueryKey(chatroomId)
    const previousMessages: Message[] = [
      { id: 1, sender: 'user', content: 'ping', createdAt: '2026-01-01T00:00:00.000Z' },
    ]
    queryClient.setQueryData(queryKey, previousMessages)

    const { result } = renderHook(() => useWebSocketStream(chatroomId), {
      wrapper: createWrapper(queryClient),
    })

    await waitFor(() => {
      expect(mockSocket.handlers.ai_message_complete).toBeTypeOf('function')
    })

    act(() => {
      mockSocket.handlers.ai_message_chunk({ chatroomId, chunk: 'partial' })
      mockSocket.handlers.ai_message_complete({
        chatroomId,
        content: 'final',
        messageId: 99,
      })
    })

    const nextMessages = queryClient.getQueryData<Message[]>(queryKey)
    expect(nextMessages).toHaveLength(2)
    expect(nextMessages?.[1]).toMatchObject({
      id: 99,
      sender: 'ai',
      content: 'final',
    })
    expect(result.current.streamingContent).toBe('')
  })

  it('tracks live tool calls and keeps them on the finished reply', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const chatroomId = 3
    queryClient.setQueryData<Message[]>(getMessagesQueryKey(chatroomId), [])
    const { result } = renderHook(() => useWebSocketStream(chatroomId), {
      wrapper: createWrapper(queryClient),
    })
    await waitFor(() => {
      expect(mockSocket.handlers.ai_tool_call).toBeTypeOf('function')
    })
    const call = {
      id: '1',
      connectorId: 'github',
      connectorName: 'GitHub',
      title: 'Search issues',
      access: 'read',
    }

    act(() => {
      mockSocket.handlers.ai_tool_call({ chatroomId, call: { ...call, status: 'running' } })
      mockSocket.handlers.ai_tool_call({ chatroomId: 99, call: { ...call, id: 'x' } })
    })
    expect(result.current.liveToolCalls).toEqual([{ ...call, status: 'running' }])

    act(() => {
      mockSocket.handlers.ai_tool_call({ chatroomId, call: { ...call, status: 'done' } })
    })
    expect(result.current.liveToolCalls).toEqual([{ ...call, status: 'done' }])

    act(() => {
      mockSocket.handlers.ai_message_complete({
        chatroomId,
        content: 'Found 2 issues.',
        messageId: 5,
        toolCalls: [{ ...call, status: 'done' }],
      })
    })
    expect(result.current.liveToolCalls).toEqual([])
    expect(queryClient.getQueryData<Message[]>(getMessagesQueryKey(chatroomId))?.[0]).toMatchObject(
      { id: 5, toolCalls: [{ ...call, status: 'done' }] },
    )
  })

  it('clears a streamed reply the server dropped without saving it', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const chatroomId = 4
    queryClient.setQueryData<Message[]>(getMessagesQueryKey(chatroomId), [])
    const { result } = renderHook(() => useWebSocketStream(chatroomId), {
      wrapper: createWrapper(queryClient),
    })
    await waitFor(() => {
      expect(mockSocket.handlers.ai_message_discarded).toBeTypeOf('function')
    })

    act(() => {
      mockSocket.handlers.ai_message_chunk({ chatroomId, chunk: 'Sorry, not found.' })
    })
    expect(result.current.streamingContent).toBe('Sorry, not found.')

    act(() => {
      mockSocket.handlers.ai_message_discarded({ chatroomId })
    })
    expect(result.current.streamingContent).toBe('')
    expect(queryClient.getQueryData<Message[]>(getMessagesQueryKey(chatroomId))).toEqual([])
  })

  it('adds a message the server sent for the user, once', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const chatroomId = 5
    queryClient.setQueryData<Message[]>(getMessagesQueryKey(chatroomId), [])
    renderHook(() => useWebSocketStream(chatroomId), { wrapper: createWrapper(queryClient) })
    await waitFor(() => {
      expect(mockSocket.handlers.user_message_created).toBeTypeOf('function')
    })
    const message = {
      id: '50',
      sender: 'user',
      content: 'Daily brief',
      createdAt: '2026-12-21T00:00:00Z',
    }

    act(() => {
      mockSocket.handlers.user_message_created({ chatroomId, message })
      mockSocket.handlers.user_message_created({ chatroomId, message })
      mockSocket.handlers.user_message_created({
        chatroomId: 99,
        message: { ...message, id: '51' },
      })
    })

    expect(queryClient.getQueryData<Message[]>(getMessagesQueryKey(chatroomId))).toEqual([
      { ...message, id: 50 },
    ])
  })
})
