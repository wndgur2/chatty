import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Message, Ollama, Tool } from 'ollama';
import {
  ChatCompletionPort,
  ChatCompletionRequest,
  ChatCompletionStreamChunk,
  ToolDefinition,
} from '../../ports/chat-completion.port';
import type { ChatMessage } from '../../shared/chat-message';
import { OLLAMA_CLIENT } from './ollama-client.provider';

function toOllamaMessage(message: ChatMessage): Message {
  const out: Message = { role: message.role, content: message.content };
  if (message.toolCalls?.length) {
    out.tool_calls = message.toolCalls.map((call) => ({
      function: { name: call.name, arguments: call.arguments },
    }));
  }
  if (message.toolName) {
    out.tool_name = message.toolName;
  }
  return out;
}

function toOllamaTool(tool: ToolDefinition): Tool {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: (tool.inputSchema ?? {
        type: 'object',
        properties: {},
      }) as Tool['function']['parameters'],
    },
  };
}

export const DEFAULT_OLLAMA_CHAT_MODEL =
  'hf.co/TrevorJS/gemma-4-E2B-it-uncensored-GGUF:Q4_K_M';

@Injectable()
export class OllamaChatCompletionAdapter implements ChatCompletionPort {
  private readonly chatModel: string;

  constructor(
    @Inject(OLLAMA_CLIENT) private readonly ollama: Ollama,
    private readonly configService: ConfigService,
  ) {
    this.chatModel = this.configService.get<string>(
      'OLLAMA_CHAT_MODEL',
      DEFAULT_OLLAMA_CHAT_MODEL,
    );
  }

  async *stream(
    req: ChatCompletionRequest,
  ): AsyncIterable<ChatCompletionStreamChunk> {
    const stream = await this.ollama.chat({
      model: req.model ?? this.chatModel,
      messages: [
        { role: 'system', content: req.systemPrompt },
        ...req.messages.map(toOllamaMessage),
      ],
      stream: true,
      options: req.decoding,
      ...(req.tools?.length ? { tools: req.tools.map(toOllamaTool) } : {}),
    });

    for await (const chunk of stream) {
      const delta = chunk.message?.content ?? '';
      const toolCalls = chunk.message?.tool_calls?.map((call) => ({
        name: call.function.name,
        arguments: call.function.arguments ?? {},
      }));
      yield toolCalls?.length ? { delta, toolCalls } : { delta };
    }
  }
}
