import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  ChatCompletionPort,
  ChatCompletionRequest,
  ChatCompletionStreamChunk,
  DecodingOptions,
} from '../../ports/chat-completion.port';
import type { ChatMessage, ChatToolCall } from '../../shared/chat-message';
import {
  cloudEndpoint,
  readCloudKeys,
  type CloudEndpoint,
  type CloudKeys,
} from './cloud-models';

/** Output cap for paid replies; reasoning tokens count toward it too. */
export const DEFAULT_PAID_MAX_OUTPUT_TOKENS = 2048;
/** Gives up on a paid request that hangs. */
const REQUEST_TIMEOUT_MS = 120_000;

/** A paid model failed; when nothing was shown yet, the caller may fall back. */
export class CloudModelError extends Error {
  constructor(
    message: string,
    readonly beforeOutput: boolean,
  ) {
    super(message);
  }
}

type WireToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  extra_content?: Record<string, unknown>;
};

type WireMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: WireToolCall[] }
  | { role: 'tool'; content: string; tool_call_id: string };

/**
 * OpenAI chat format. Tool calls keep the provider's id when we have it;
 * otherwise one is made up and each tool result takes the next open call's
 * id. Without tool definitions in the request, earlier tool turns become
 * plain text, since some providers reject tool turns then.
 */
export function toWireMessages(
  systemPrompt: string,
  messages: ChatMessage[],
  opts: { withTools?: boolean } = {},
): WireMessage[] {
  const withTools = opts.withTools ?? true;
  const out: WireMessage[] = [{ role: 'system', content: systemPrompt }];
  let open: { id: string; name: string }[] = [];
  messages.forEach((m, i) => {
    if (m.role === 'assistant') {
      if (!withTools && m.toolCalls?.length) {
        const used = m.toolCalls
          .map((c) => `${c.name}(${JSON.stringify(c.arguments)})`)
          .join(', ');
        out.push({
          role: 'assistant',
          content: [m.content, `[Used tools: ${used}]`]
            .filter(Boolean)
            .join('\n'),
        });
        open = [];
        return;
      }
      const calls: WireToolCall[] = (m.toolCalls ?? []).map((call, j) => ({
        id: call.id ?? `call_${i}_${j}`,
        type: 'function',
        function: {
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        },
        ...(call.extra ? { extra_content: call.extra } : {}),
      }));
      open = calls.map((c) => ({ id: c.id, name: c.function.name }));
      out.push({
        role: 'assistant',
        content: m.content,
        ...(calls.length ? { tool_calls: calls } : {}),
      });
      return;
    }
    if (m.role === 'tool') {
      const at = open.findIndex((c) => c.name === m.toolName);
      const call = at >= 0 ? open.splice(at, 1)[0] : open.shift();
      if (withTools && call) {
        out.push({ role: 'tool', content: m.content, tool_call_id: call.id });
      } else {
        out.push({
          role: 'user',
          content: `Result of ${m.toolName ?? 'a tool'}:\n${m.content}`,
        });
      }
      return;
    }
    open = [];
    // Only the first message is the system prompt. Later instructions (such
    // as the one for a proactive follow-up) go in as a user turn; otherwise
    // Claude would carry on its own last message.
    out.push({ role: 'user', content: m.content });
  });
  return out;
}

function decodingParams(
  endpoint: CloudEndpoint,
  maxOutputTokens: number,
  decoding?: DecodingOptions,
) {
  const params: Record<string, number> = {};
  // Ollama's short proactive limit would be used up by reasoning, so the cap
  // never goes below the paid default.
  const max = Math.max(decoding?.num_predict ?? 0, maxOutputTokens);
  const openaiDirect =
    endpoint.via === 'direct' && endpoint.provider === 'openai';
  if (openaiDirect) params.max_completion_tokens = max;
  else params.max_tokens = max;
  const t = decoding?.temperature;
  // OpenAI's reasoning models reject temperature; Anthropic allows 0 to 1.
  if (t !== undefined && !openaiDirect)
    params.temperature = endpoint.provider === 'anthropic' ? Math.min(t, 1) : t;
  return params;
}

type StreamDelta = {
  content?: string | null;
  tool_calls?: {
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
    extra_content?: Record<string, unknown>;
  }[];
};

type WireUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  /** OpenRouter: what the request cost, in dollars. */
  cost?: number;
};

type StreamChunk = {
  error?: { message?: string };
  usage?: WireUsage | null;
  choices?: { delta?: StreamDelta; finish_reason?: string | null }[];
};

function parseArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Reads `data:` lines from a server-sent event stream. */
async function* sseData(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
  const last = buffer.trim();
  if (last.startsWith('data:')) yield last.slice(5).trim();
}

/** Paid models through OpenRouter or each company's OpenAI-compatible API. */
@Injectable()
export class CloudChatCompletionAdapter implements ChatCompletionPort {
  private readonly keys: CloudKeys;
  private readonly maxOutputTokens: number;

  constructor(config: ConfigService) {
    this.keys = readCloudKeys((name) => config.get<string>(name));
    const max = Number(config.get<string>('PAID_MAX_OUTPUT_TOKENS'));
    this.maxOutputTokens =
      Number.isFinite(max) && max > 0 ? max : DEFAULT_PAID_MAX_OUTPUT_TOKENS;
  }

  async *stream(
    req: ChatCompletionRequest,
  ): AsyncIterable<ChatCompletionStreamChunk> {
    const endpoint = req.model
      ? cloudEndpoint(req.model, this.keys)
      : undefined;
    if (!endpoint)
      throw new CloudModelError(
        `No API key on this server for model "${req.model}".`,
        true,
      );
    const withTools = Boolean(req.tools?.length);
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const label = `${endpoint.provider} (${endpoint.via})`;

    const res = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${endpoint.apiKey}`,
        ...(endpoint.via === 'openrouter' ? { 'X-Title': 'Chatty' } : {}),
      },
      body: JSON.stringify({
        model: endpoint.model,
        stream: true,
        // Token counts come in the last chunk (OpenRouter always sends them).
        stream_options: { include_usage: true },
        messages: toWireMessages(req.systemPrompt, req.messages, { withTools }),
        ...decodingParams(endpoint, this.maxOutputTokens, req.decoding),
        ...(withTools
          ? {
              tools: req.tools!.map((tool) => ({
                type: 'function',
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.inputSchema ?? {
                    type: 'object',
                    properties: {},
                  },
                },
              })),
            }
          : {}),
        ...(req.responseFormat?.type === 'json_schema'
          ? {
              response_format: {
                type: 'json_schema',
                json_schema: {
                  name: 'response',
                  schema: req.responseFormat.schema,
                },
              },
            }
          : {}),
      }),
      signal: req.signal ? AbortSignal.any([req.signal, timeout]) : timeout,
    }).catch((err: Error) => {
      throw new CloudModelError(
        `${label} request failed: ${err.message}`,
        true,
      );
    });
    if (!res.ok || !res.body) {
      const text = (await res.text().catch(() => '')).slice(0, 300);
      throw new CloudModelError(
        `${label} answered ${res.status}: ${text}`,
        true,
      );
    }

    type Pending = {
      name: string;
      args: string;
      id?: string;
      extra?: Record<string, unknown>;
    };
    const calls = new Map<number, Pending>();
    let produced = false;
    let usage: WireUsage | undefined;
    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') break;
      let chunk: StreamChunk;
      try {
        chunk = JSON.parse(data) as StreamChunk;
      } catch {
        continue;
      }
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (chunk.error || choice?.finish_reason === 'error') {
        throw new CloudModelError(
          `${label} stream failed: ${chunk.error?.message ?? 'unknown error'}`,
          !produced,
        );
      }
      const delta = choice?.delta;
      if (!delta) continue;
      for (const call of delta.tool_calls ?? []) {
        const key = call.index ?? calls.size;
        const entry: Pending = calls.get(key) ?? { name: '', args: '' };
        entry.name += call.function?.name ?? '';
        entry.args += call.function?.arguments ?? '';
        if (call.id) entry.id = call.id;
        if (call.extra_content) entry.extra = call.extra_content;
        calls.set(key, entry);
      }
      if (delta.content) {
        produced = true;
        yield { delta: delta.content };
      }
    }

    const toolCalls: ChatToolCall[] = [...calls.values()]
      .filter((c) => c.name)
      .map((c) => ({
        name: c.name,
        arguments: parseArguments(c.args),
        ...(c.id ? { id: c.id } : {}),
        ...(c.extra ? { extra: c.extra } : {}),
      }));
    if (!toolCalls.length && !produced)
      throw new CloudModelError(`${label} returned an empty reply.`, true);
    yield {
      delta: '',
      ...(toolCalls.length ? { toolCalls } : {}),
      ...(usage
        ? {
            usage: {
              inputTokens: usage.prompt_tokens ?? 0,
              outputTokens: usage.completion_tokens ?? 0,
              ...(typeof usage.cost === 'number'
                ? { costUsd: usage.cost }
                : {}),
            },
          }
        : {}),
    };
  }
}
