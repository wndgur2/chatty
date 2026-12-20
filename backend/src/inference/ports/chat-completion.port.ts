import { ChatMessage, ChatToolCall } from '../shared/chat-message';

export const CHAT_COMPLETION_PORT = Symbol('ChatCompletionPort');

export type DecodingOptions = {
  temperature?: number;
  repeat_penalty?: number;
  num_predict?: number;
};

export type ToolDefinition = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

export type ResponseFormat =
  | { type: 'text' }
  | {
      type: 'json_schema';
      schema: Record<string, unknown>;
    };

export interface ChatCompletionRequest {
  /** Provider model id; the configured default when left out. */
  model?: string;
  messages: ChatMessage[];
  systemPrompt: string;
  decoding?: DecodingOptions;
  tools?: ToolDefinition[];
  responseFormat?: ResponseFormat;
  signal?: AbortSignal;
  /** Who pays for a paid model's reply; paid requests without it are not metered. */
  billing?: BillingContext;
}

export type BillingContext = { userId: bigint; chatroomId?: bigint };

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  /** Provider cost in US dollars, when the provider reports it. */
  costUsd?: number;
};

export interface ChatCompletionStreamChunk {
  delta: string;
  /** Tool calls the model asked for in this chunk. */
  toolCalls?: ChatToolCall[];
  /** Token use of the whole request, sent once at the end (paid models). */
  usage?: TokenUsage;
}

export interface ChatCompletionPort {
  stream(req: ChatCompletionRequest): AsyncIterable<ChatCompletionStreamChunk>;
}
