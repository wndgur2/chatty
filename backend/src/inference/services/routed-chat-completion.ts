import { Injectable, Logger } from '@nestjs/common';
import type {
  ChatCompletionPort,
  ChatCompletionRequest,
  ChatCompletionStreamChunk,
  TokenUsage,
} from '../ports/chat-completion.port';
import { OllamaChatCompletionAdapter } from '../providers/ollama/ollama-chat-completion.adapter';
import {
  CloudChatCompletionAdapter,
  CloudModelError,
} from '../providers/cloud/cloud-chat-completion.adapter';
import { CloudModelCatalogService } from '../providers/cloud/cloud-model-catalog.service';
import { cloudProviderOf } from '../providers/cloud/cloud-models';
import { CreditService } from '../../billing/services/credit.service';

/** Rough token count when a provider sends none; errs on the high side. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2);
}

/**
 * Paid models ("openai/…", "anthropic/…", "google/…") go to the cloud; the
 * rest to Ollama. Each paid request is metered and charged to the buddy's
 * owner. When a paid model fails before answering (no credit at the
 * provider, rate limit, outage), the free default answers instead, for free.
 */
@Injectable()
export class RoutedChatCompletion implements ChatCompletionPort {
  private readonly logger = new Logger(RoutedChatCompletion.name);

  constructor(
    private readonly ollama: OllamaChatCompletionAdapter,
    private readonly cloud: CloudChatCompletionAdapter,
    private readonly cloudCatalog: CloudModelCatalogService,
    private readonly credits: CreditService,
  ) {}

  stream(req: ChatCompletionRequest): AsyncIterable<ChatCompletionStreamChunk> {
    return req.model && cloudProviderOf(req.model)
      ? this.cloudWithFallback(req)
      : this.ollama.stream(req);
  }

  private async *cloudWithFallback(
    req: ChatCompletionRequest,
  ): AsyncIterable<ChatCompletionStreamChunk> {
    let usage: TokenUsage | undefined;
    let output = '';
    let fallBack = false;
    try {
      for await (const chunk of this.cloud.stream(req)) {
        if (chunk.usage) usage = chunk.usage;
        output += chunk.delta;
        if (chunk.toolCalls?.length) output += JSON.stringify(chunk.toolCalls);
        yield chunk;
      }
    } catch (err) {
      if (!(err instanceof CloudModelError) || !err.beforeOutput) throw err;
      fallBack = true;
      this.logger.warn(
        `Paid model ${req.model} failed, answering with the free model: ${err.message}`,
      );
    } finally {
      // Also runs when the reader stops early (the user left mid-reply).
      if (!fallBack) await this.meter(req, usage, output);
    }
    if (fallBack) {
      const { model: _paid, billing: _billing, ...rest } = req;
      void _paid;
      void _billing;
      yield* this.ollama.stream(rest);
    }
  }

  private async meter(
    req: ChatCompletionRequest,
    usage: TokenUsage | undefined,
    output: string,
  ) {
    if (!req.billing || !req.model || (!usage && !output)) return;
    try {
      const inputTokens =
        usage?.inputTokens ??
        estimateTokens(
          req.systemPrompt + req.messages.map((m) => m.content).join('\n'),
        );
      const outputTokens = usage?.outputTokens ?? estimateTokens(output);
      let costUsd = usage?.costUsd;
      if (costUsd === undefined) {
        const price = await this.cloudCatalog.priceOf(req.model);
        costUsd =
          (inputTokens * price.input + outputTokens * price.output) / 1e6;
      }
      await this.credits.charge(req.billing.userId, {
        model: req.model,
        chatroomId: req.billing.chatroomId,
        inputTokens,
        outputTokens,
        costUsd,
      });
    } catch (err) {
      this.credits.logChargeFailure(req.billing.userId, err);
    }
  }
}
