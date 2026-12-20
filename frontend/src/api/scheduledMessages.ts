import type { CreateScheduledMessageRequest, ScheduledMessage } from '../types/api'
import { apiClient } from './client'

export function getScheduledMessages(chatroomId: number): Promise<ScheduledMessage[]> {
  return apiClient.get(`/chatrooms/${chatroomId}/scheduled-messages`)
}

export function createScheduledMessage({
  chatroomId,
  data,
}: {
  chatroomId: number
  data: CreateScheduledMessageRequest
}): Promise<ScheduledMessage> {
  return apiClient.post(`/chatrooms/${chatroomId}/scheduled-messages`, data)
}

export function deleteScheduledMessage({
  chatroomId,
  id,
}: {
  chatroomId: number
  id: string
}): Promise<void> {
  return apiClient.delete(`/chatrooms/${chatroomId}/scheduled-messages/${id}`)
}
