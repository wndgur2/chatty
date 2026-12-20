import { useQuery } from '@tanstack/react-query'
import { getChatModels } from '../../../api/models'

export const useChatModels = (enabled = true) =>
  useQuery({
    queryKey: ['chat-models'],
    queryFn: getChatModels,
    enabled,
    staleTime: 60_000,
  })
