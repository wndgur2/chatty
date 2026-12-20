import { Injectable } from '@nestjs/common';
import type {
  ChatCompletionPort,
  ChatCompletionRequest,
  ChatCompletionStreamChunk,
} from '../ports/chat-completion.port';
import { OllamaChatCompletionAdapter } from '../providers/ollama/ollama-chat-completion.adapter';
import { CloudChatCompletionAdapter } from '../providers/cloud/cloud-chat-completion.adapter';
import { cloudProviderOf } from '../providers/cloud/cloud-models';

/** Paid models ("openai/…", "anthropic/…", "google/…") go to the cloud; the rest to Ollama. */
@Injectable()
export class RoutedChatCompletion implements ChatCompletionPort {
  constructor(
    private readonly ollama: OllamaChatCompletionAdapter,
    private readonly cloud: CloudChatCompletionAdapter,
  ) {}

  stream(req: ChatCompletionRequest): AsyncIterable<ChatCompletionStreamChunk> {
    return req.model && cloudProviderOf(req.model)
      ? this.cloud.stream(req)
      : this.ollama.stream(req);
  }
}
