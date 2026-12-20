import { useState } from 'react'
import type { Chatroom, Message, ToolCall } from '../../../types/api'
import ChatBubble from './ChatBubble'
import { STREAMING_MESSAGE_ID } from '../hooks/useWebSocketStream'

interface InferIndicatorProps {
  chatroom: Chatroom
  content?: string
  toolCalls?: ToolCall[]
}

export default function InferIndicator({
  chatroom,
  content = '',
  toolCalls = [],
}: InferIndicatorProps) {
  const [createdAt] = useState(() => new Date().toISOString())
  const message: Message = {
    id: STREAMING_MESSAGE_ID,
    sender: 'ai',
    content,
    createdAt,
    toolCalls,
  }

  return <ChatBubble chatroom={chatroom} message={message} />
}
