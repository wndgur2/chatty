export interface ChatToolCall {
  name: string;
  arguments: Record<string, unknown>;
  /** Provider's call id, sent back with the result when known. */
  id?: string;
  /** Provider data that must come back unchanged (e.g. Gemini thought signatures). */
  extra?: Record<string, unknown>;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  /** Tool calls the assistant asked for (assistant messages only). */
  toolCalls?: ChatToolCall[];
  /** Name of the tool whose result this is (tool messages only). */
  toolName?: string;
}
