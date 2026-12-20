import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { io, Socket } from 'socket.io-client'
import { getMessagesQueryKey } from '../queryKeys'
import { scheduledMessageKeys } from './useScheduledMessages'
import type { Message, ToolCall } from '../../../types/api'

const useDevProxy =
  import.meta.env.DEV && (import.meta.env.VITE_DEV_PROXY_TARGET?.trim()?.length ?? 0) > 0
const WS_URL = useDevProxy ? undefined : import.meta.env.VITE_API_URL?.trim()

export const STREAMING_MESSAGE_ID = Number.MAX_SAFE_INTEGER

export const useWebSocketStream = (chatroomId: number) => {
  const queryClient = useQueryClient()

  const socketRef = useRef<Socket | null>(null)
  const [isTyping, setIsTyping] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [liveToolCalls, setLiveToolCalls] = useState<ToolCall[]>([])

  const handleToolCall = useEffectEvent((payload: { chatroomId: number; call: ToolCall }) => {
    if (payload.chatroomId !== chatroomId || !payload.call?.id) return
    setLiveToolCalls((calls) => {
      const i = calls.findIndex((c) => c.id === payload.call.id)
      if (i === -1) return [...calls, payload.call]
      const next = calls.slice()
      next[i] = payload.call
      return next
    })
  })

  const handleTypingState = useEffectEvent((payload: { chatroomId: number; isTyping: boolean }) => {
    if (payload.chatroomId !== chatroomId) return
    setIsTyping(payload.isTyping)
  })

  const handleMessageChunk = useEffectEvent((payload: { chatroomId: number; chunk: string }) => {
    if (payload.chatroomId !== chatroomId) return
    setIsTyping(false)
    setStreamingContent(payload.chunk)
  })

  const handleMessageComplete = useEffectEvent(
    (payload: {
      chatroomId: number
      content: string
      messageId: number
      toolCalls?: ToolCall[]
    }) => {
      if (payload.chatroomId !== chatroomId) return

      queryClient.setQueryData<Message[]>(getMessagesQueryKey(chatroomId), (oldMessages) => {
        if (!oldMessages) return []

        const filteredMessages = oldMessages.filter((message) => message.id !== payload.messageId)

        const finalMessage: Message = {
          id: payload.messageId,
          sender: 'ai',
          content: payload.content || streamingContent,
          createdAt: new Date().toISOString(),
          ...(payload.toolCalls?.length ? { toolCalls: payload.toolCalls } : {}),
        }

        return [...filteredMessages, finalMessage]
      })

      setStreamingContent('')
      setLiveToolCalls([])
      setIsTyping(false)
    },
  )

  /** A message the server sent for the user, e.g. a scheduled one. */
  const handleUserMessageCreated = useEffectEvent(
    (payload: { chatroomId: number; message: Message & { id: number | string } }) => {
      if (payload.chatroomId !== chatroomId) return
      const message = { ...payload.message, id: Number(payload.message.id) }
      queryClient.setQueryData<Message[]>(getMessagesQueryKey(chatroomId), (old = []) =>
        old.some((m) => m.id === message.id) ? old : [...old, message],
      )
      queryClient.invalidateQueries({ queryKey: scheduledMessageKeys.chatroom(chatroomId) })
    },
  )

  const handleMessageDiscarded = useEffectEvent((payload: { chatroomId: number }) => {
    if (payload.chatroomId !== chatroomId) return
    setStreamingContent('')
    setLiveToolCalls([])
    setIsTyping(false)
  })

  useEffect(() => {
    if (!chatroomId || socketRef.current?.connected) return

    const socket = io(WS_URL, {
      path: '/socket.io',
      transports: ['websocket'],
    })
    const handleAnySocketEvent = (eventName: string, ...args: unknown[]) => {
      if (import.meta.env.DEV) {
        console.log(`Socket message received: ${eventName}`, ...args)
      }
    }
    socketRef.current = socket
    socket.onAny(handleAnySocketEvent)

    socket.on('connect', () => {
      setStreamingContent('')
      setLiveToolCalls([])
      console.log(`Socket.io connected for chatroom ${chatroomId}`)
      socket.emit('joinRoom', { chatroomId })
    })

    socket.on('ai_typing_state', handleTypingState)
    socket.on('ai_message_chunk', handleMessageChunk)
    socket.on('ai_message_complete', handleMessageComplete)
    socket.on('ai_message_discarded', handleMessageDiscarded)
    socket.on('user_message_created', handleUserMessageCreated)
    socket.on('ai_tool_call', handleToolCall)

    socket.on('disconnect', () => {
      console.log(`Socket.io disconnected for chatroom ${chatroomId}`)
    })

    return () => {
      if (!socketRef.current) return
      socketRef.current.offAny(handleAnySocketEvent)
      socketRef.current.off('ai_typing_state', handleTypingState)
      socketRef.current.off('ai_message_chunk', handleMessageChunk)
      socketRef.current.off('ai_message_complete', handleMessageComplete)
      socketRef.current.off('ai_message_discarded', handleMessageDiscarded)
      socketRef.current.off('user_message_created', handleUserMessageCreated)
      socketRef.current.off('ai_tool_call', handleToolCall)
      socketRef.current.emit('leaveRoom', { chatroomId })
      socketRef.current.disconnect()
      socketRef.current = null
    }
  }, [chatroomId])

  return {
    getSocket: () => socketRef.current,
    isTyping,
    streamingContent,
    liveToolCalls,
  }
}
