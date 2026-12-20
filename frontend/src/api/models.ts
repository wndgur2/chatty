import type { ChatModelList } from '../types/api'
import { apiClient } from './client'

export function getChatModels(): Promise<ChatModelList> {
  return apiClient.get('/models')
}
