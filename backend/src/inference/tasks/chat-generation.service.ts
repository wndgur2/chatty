import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CHAT_COMPLETION_PORT,
  type BillingContext,
  type ChatCompletionPort,
  type ToolDefinition,
} from '../ports/chat-completion.port';
import { ChatMessage, ChatToolCall } from '../shared/chat-message';
import {
  DEFAULT_CHAT_OLLAMA_OPTIONS,
  VOLUNTARY_OLLAMA_OPTIONS,
} from '../providers/ollama/ollama-options';
import { applyCreativity } from '../shared/buddy-settings';

/** Rounds of tool calls allowed before the model must answer in text. */
export const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_CALLS_PER_ROUND = 5;

export interface ChatGenerationTools {
  definitions: ToolDefinition[];
  /** Runs one tool and returns its result as text for the model. */
  execute(name: string, args: Record<string, unknown>): Promise<string>;
}

export interface ChatGenerationOptions {
  proactive?: boolean;
  /** Provider model id for this buddy; the default when left out. */
  model?: string;
  /** Buddy creativity (temperature); the default when left out. */
  creativity?: number | null;
  tools?: ChatGenerationTools;
  /**
   * Appended to each tool result. Small models follow the latest text most,
   * so a reminder here (e.g. the reply language) outweighs the system prompt.
   */
  toolResultReminder?: string;
  /** Who pays when the model is a paid one. */
  billing?: BillingContext;
}

function isToolsUnsupportedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /does not support tools|support tool use/i.test(message);
}

@Injectable()
export class ChatGenerationService {
  private readonly logger = new Logger(ChatGenerationService.name);

  constructor(
    @Inject(CHAT_COMPLETION_PORT)
    private readonly chatCompletionPort: ChatCompletionPort,
  ) {}

  async generate(
    history: ChatMessage[],
    systemPrompt: string,
    onChunk?: (fullContent: string) => void,
    opts?: ChatGenerationOptions,
  ) {
    // Proactive messages keep their own low temperature.
    const decoding = opts?.proactive
      ? { ...VOLUNTARY_OLLAMA_OPTIONS }
      : applyCreativity({ ...DEFAULT_CHAT_OLLAMA_OPTIONS }, opts?.creativity);
    let tools = opts?.tools?.definitions.length ? opts.tools : undefined;
    const messages = [...history];
    let fullContent = '';

    for (let round = 0; ; round++) {
      // On the last round tools are withheld so the model has to answer.
      const offerTools = tools && round < MAX_TOOL_ROUNDS ? tools : undefined;
      let roundContent = '';
      const toolCalls: ChatToolCall[] = [];

      try {
        const stream = this.chatCompletionPort.stream({
          ...(opts?.model ? { model: opts.model } : {}),
          ...(opts?.billing ? { billing: opts.billing } : {}),
          messages: [...messages],
          systemPrompt,
          decoding,
          ...(offerTools ? { tools: offerTools.definitions } : {}),
        });
        for await (const chunk of stream) {
          if (chunk.toolCalls?.length) toolCalls.push(...chunk.toolCalls);
          const text = chunk.delta;
          if (text) {
            roundContent += text;
            fullContent += text;
            onChunk?.(fullContent);
          }
        }
      } catch (err) {
        if (offerTools && roundContent === '' && isToolsUnsupportedError(err)) {
          this.logger.warn(
            'Chat model does not support tool calling; answering without connectors.',
          );
          tools = undefined;
          continue;
        }
        throw err;
      }

      if (!offerTools || toolCalls.length === 0) {
        return fullContent;
      }

      const calls = toolCalls.slice(0, MAX_TOOL_CALLS_PER_ROUND);
      messages.push({
        role: 'assistant',
        content: roundContent,
        toolCalls: calls,
      });
      for (const call of calls) {
        const result = await offerTools.execute(call.name, call.arguments);
        const content = opts?.toolResultReminder
          ? `${result}\n\n(${opts.toolResultReminder})`
          : result;
        messages.push({ role: 'tool', toolName: call.name, content });
      }
      if (roundContent && !fullContent.endsWith('\n')) {
        fullContent += '\n\n';
      }
    }
  }
}
