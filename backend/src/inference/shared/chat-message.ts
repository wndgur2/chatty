export interface ChatToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  /** Tool calls the assistant asked for (assistant messages only). */
  toolCalls?: ChatToolCall[];
  /** Name of the tool whose result this is (tool messages only). */
  toolName?: string;
}
