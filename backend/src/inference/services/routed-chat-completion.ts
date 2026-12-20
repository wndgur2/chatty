import { Injectable, Logger } from '@nestjs/common';
import type {
  ChatCompletionPort,
  ChatCompletionRequest,
  ChatCompletionStreamChunk,
} from '../ports/chat-completion.port';
import { OllamaChatCompletionAdapter } from '../providers/ollama/ollama-chat-completion.adapter';
import {
  CloudChatCompletionAdapter,
  CloudModelError,
} from '../providers/cloud/cloud-chat-completion.adapter';
import { cloudProviderOf } from '../providers/cloud/cloud-models';

/**
 * Paid models ("openai/…", "anthropic/…", "google/…") go to the cloud; the
 * rest to Ollama. When a paid model fails before answering (no credit, rate
 * limit, outage), the free default answers instead so the buddy is not silent.
 */
@Injectable()
export class RoutedChatCompletion implements ChatCompletionPort {
  private readonly logger = new Logger(RoutedChatCompletion.name);

  constructor(
    private readonly ollama: OllamaChatCompletionAdapter,
    private readonly cloud: CloudChatCompletionAdapter,
  ) {}

  stream(req: ChatCompletionRequest): AsyncIterable<ChatCompletionStreamChunk> {
    return req.model && cloudProviderOf(req.model)
      ? this.cloudWithFallback(req)
      : this.ollama.stream(req);
  }

  private async *cloudWithFallback(
    req: ChatCompletionRequest,
  ): AsyncIterable<ChatCompletionStreamChunk> {
    try {
      yield* this.cloud.stream(req);
    } catch (err) {
      if (!(err instanceof CloudModelError) || !err.beforeOutput) throw err;
      this.logger.warn(
        `Paid model ${req.model} failed, answering with the free model: ${err.message}`,
      );
      const { model: _paid, ...rest } = req;
      void _paid;
      yield* this.ollama.stream(rest);
    }
  }
}
