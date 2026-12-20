import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  connectConnector,
  disconnectConnector,
  getChatroomConnectors,
  getConnectors,
  updateChatroomConnectors,
} from '../../../api/connectors'
import { connectorKeys } from '../queryKeys'

export const useConnectorCatalog = (enabled = true) =>
  useQuery({
    queryKey: connectorKeys.catalog(),
    queryFn: getConnectors,
    enabled,
  })

export const useChatroomConnectors = (chatroomId: number, enabled = true) =>
  useQuery({
    queryKey: connectorKeys.chatroom(chatroomId),
    queryFn: () => getChatroomConnectors(chatroomId),
    enabled,
  })

export const useConnectConnector = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: connectConnector,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: connectorKeys.all }),
  })
}

export const useDisconnectConnector = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: disconnectConnector,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: connectorKeys.all }),
  })
}

export const useUpdateChatroomConnectors = (chatroomId: number) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: updateChatroomConnectors,
    onSuccess: (data) => queryClient.setQueryData(connectorKeys.chatroom(chatroomId), data),
  })
}
