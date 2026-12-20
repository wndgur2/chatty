import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createScheduledMessage,
  deleteScheduledMessage,
  getScheduledMessages,
} from '../../../api/scheduledMessages'
import type { ScheduledMessage } from '../../../types/api'

export const scheduledMessageKeys = {
  chatroom: (chatroomId: number) => ['scheduled-messages', chatroomId] as const,
}

export const useScheduledMessages = (chatroomId: number) =>
  useQuery({
    queryKey: scheduledMessageKeys.chatroom(chatroomId),
    queryFn: () => getScheduledMessages(chatroomId),
    enabled: !!chatroomId,
    // A sent one-off disappears and a repeating one moves on: keep it fresh.
    refetchInterval: 60_000,
  })

export const useCreateScheduledMessage = (chatroomId: number) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createScheduledMessage,
    onSuccess: (created) =>
      queryClient.setQueryData<ScheduledMessage[]>(
        scheduledMessageKeys.chatroom(chatroomId),
        (old = []) => [...old, created].sort((a, b) => a.sendAt.localeCompare(b.sendAt)),
      ),
  })
}

export const useDeleteScheduledMessage = (chatroomId: number) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteScheduledMessage,
    onMutate: ({ id }) => {
      const key = scheduledMessageKeys.chatroom(chatroomId)
      const previous = queryClient.getQueryData<ScheduledMessage[]>(key)
      queryClient.setQueryData<ScheduledMessage[]>(key, (old = []) =>
        old.filter((m) => m.id !== id),
      )
      return { previous }
    },
    onError: (_e, _v, context) =>
      queryClient.setQueryData(scheduledMessageKeys.chatroom(chatroomId), context?.previous),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: scheduledMessageKeys.chatroom(chatroomId) }),
  })
}
