// Core entity types
export interface Chatroom {
  id: number
  name: string
  basePrompt: string | null
  profileImageUrl: string | null
  /** Model id for this buddy; null uses the server default. */
  chatModel?: string | null
  /** Sampling temperature; null uses the default. */
  creativity?: number | null
  replyLength?: ReplyLength | null
  createdAt: string // ISO 8601 Date string
  updatedAt?: string // ISO 8601 Date string
}

export type ReplyLength = 'short' | 'normal' | 'long'

/** Model settings of a buddy. null resets one to the default. */
export interface BuddyModelSettings {
  chatModel: string | null
  creativity: number | null
  replyLength: ReplyLength | null
}

export interface ChatModel {
  id: string
  label: string
  sizeBytes?: number
  /** Whether the model can use connected apps; undefined when unknown. */
  supportsTools?: boolean
  /** free runs on the Chatty server; paid is billed per token. */
  tier?: 'free' | 'paid'
  /** openai, anthropic or google for paid models. */
  provider?: string
  /** US dollars per million tokens. */
  pricePerMillion?: { input: number; output: number }
}

export interface ChatModelList {
  defaultModel: string
  models: ChatModel[]
  /** Paid replies a signed-in user gets per day. */
  paidDailyLimit?: number
  /** Won of credit charged per US dollar of provider cost. */
  wonPerUsd?: number
}

export interface CreditPack {
  id: string
  /** What the buyer pays, in won. */
  priceWon: number
  /** Credit added, in won. */
  creditWon: number
}

export interface CreditTransaction {
  id: string
  kind: 'purchase' | 'usage' | 'grant' | 'refund'
  amountWon: number
  balanceAfterWon: number
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  createdAt: string
}

export interface BillingOverview {
  balanceWon: number
  wonPerUsd: number
  packs: CreditPack[]
  payments: { enabled: boolean; testMode: boolean }
  transactions: CreditTransaction[]
}

export interface CheckoutOrder {
  orderId: string
  orderName: string
  amount: number
  clientKey: string
  customerKey: string
}

export interface ConfirmPaymentResult {
  status: 'paid' | 'pending'
  creditWon: number
  balanceWon: number
}

export type ScheduleRepeat = 'none' | 'daily' | 'weekdays' | 'weekly'

export interface ScheduledMessage {
  id: string
  chatroomId: string
  content: string
  /** Next send time, ISO 8601. */
  sendAt: string
  repeat: ScheduleRepeat
  timezone: string
  createdAt: string
}

export interface CreateScheduledMessageRequest {
  content: string
  sendAt: string
  repeat: ScheduleRepeat
  timezone: string
}

export interface Message {
  id: number
  sender: 'user' | 'ai'
  content: string
  createdAt: string // ISO 8601 Date string
  /** Connector tools the AI used for this reply. */
  toolCalls?: ToolCall[]
}

/** One connector tool call, live or saved with a reply. */
export interface ToolCall {
  id: string
  connectorId: string
  connectorName: string
  /** Short action label, e.g. "Search issues". */
  title: string
  access: 'read' | 'write'
  status: 'running' | 'done' | 'failed'
}

// Custom request/response structures
export interface CreateChatroomRequest extends Partial<BuddyModelSettings> {
  name: string
  basePrompt: string
  profileImage?: File | Blob
}

export interface UpdateChatroomRequest extends Partial<BuddyModelSettings> {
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
