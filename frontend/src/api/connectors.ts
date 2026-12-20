import type {
  ChatroomConnectorSetting,
  ChatroomConnectorsResponse,
  Connector,
  ConnectorCatalogResponse,
} from '../types/api'
import { apiClient } from './client'

export function getConnectors(): Promise<ConnectorCatalogResponse> {
  return apiClient.get('/connectors')
}

export function connectConnector({
  connectorId,
  credentials,
}: {
  connectorId: string
  credentials: Record<string, string>
}): Promise<Connector> {
  return apiClient.put(`/connectors/${encodeURIComponent(connectorId)}`, {
    credentials,
  })
}

export function startConnectorOAuth({
  connectorId,
  fields,
}: {
  connectorId: string
  fields?: Record<string, string>
}): Promise<{ url: string }> {
  // withCredentials: the response sets the cookie that ties the sign-in to this browser.
  return apiClient.post(
    `/connectors/${encodeURIComponent(connectorId)}/oauth/start`,
    { fields: fields ?? {} },
    { withCredentials: true },
  )
}

export function disconnectConnector(connectorId: string): Promise<{ success: true }> {
  return apiClient.delete(`/connectors/${encodeURIComponent(connectorId)}`)
}

export function getChatroomConnectors(chatroomId: number): Promise<ChatroomConnectorsResponse> {
  return apiClient.get(`/chatrooms/${chatroomId}/connectors`)
}

export function updateChatroomConnectors({
  chatroomId,
  connectors,
}: {
  chatroomId: number
  connectors: ChatroomConnectorSetting[]
}): Promise<ChatroomConnectorsResponse> {
  return apiClient.put(`/chatrooms/${chatroomId}/connectors`, { connectors })
}
