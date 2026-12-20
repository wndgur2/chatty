// Core entity types
export interface Chatroom {
  id: number
  name: string
  basePrompt: string | null
  profileImageUrl: string | null
  createdAt: string // ISO 8601 Date string
  updatedAt?: string // ISO 8601 Date string
}

export interface Message {
  id: number
  sender: 'user' | 'ai'
  content: string
  createdAt: string // ISO 8601 Date string
}

// Custom request/response structures
export interface CreateChatroomRequest {
  name: string
  basePrompt: string
  profileImage?: File | Blob
}

export interface UpdateChatroomRequest {
  name?: string
  basePrompt?: string
  profileImage?: File | Blob
}

export interface SendMessageRequest {
  content: string
}

export interface SendMessageResponse {
  messageId: number
  status: 'processing' | 'success' | 'failed'
  message: Message
}

export interface RegisterNotificationRequest {
  deviceToken: string
}

export interface RegisterNotificationResponse {
  status: 'success' | 'error'
  message: string
}

export interface SendTestNotificationRequest {
  chatroomId: string
}

export interface SendTestNotificationResponse {
  status: 'success' | 'error'
  message: string
}

export interface User {
  id: string
  username: string
}

export interface LoginRequest {
  username: string
}

export interface LoginResponse {
  accessToken: string
  user: User
}

// Connectors
export type ConnectorCategory =
  | 'developer'
  | 'productivity'
  | 'communication'
  | 'search'
  | 'knowledge'
  | 'business'
  | 'lifestyle'
  | 'design'

export interface ConnectorAuthField {
  key: string
  label: string
  secret: boolean
  placeholder?: string
  optional?: boolean
  helpText?: string
}

export interface ConnectorTool {
  name: string
  description: string
  access: 'read' | 'write'
}

export interface Connector {
  id: string
  name: string
  category: ConnectorCategory
  description: string
  docsUrl: string
  requiresCredentials: boolean
  /** none: ready to use; oauth: sign in with the service; key: paste a key. */
  authType: 'none' | 'oauth' | 'key'
  /** Asked before the sign-in page opens (e.g. a Shopify store). */
  preFields: ConnectorAuthField[]
  connectedVia: 'oauth' | 'key' | null
  /** Account, workspace or site the connection belongs to. */
  account: string | null
  hasWriteTools: boolean
  authFields: ConnectorAuthField[]
  tools: ConnectorTool[]
  connected: boolean
  /** Saved key can no longer be read on the server; connect again. */
  needsReconnect: boolean
  connectedAt: string | null
  values: Record<string, string>
}

export interface ConnectorCatalogResponse {
  credentialsEnabled: boolean
  connectors: Connector[]
}

export interface ChatroomConnectorSetting {
  connectorId: string
  allowWrite?: boolean
}

export interface ChatroomConnector {
  connectorId: string
  name: string
  allowWrite: boolean
  ready: boolean
}

export interface ChatroomConnectorsResponse {
  connectors: ChatroomConnector[]
}
