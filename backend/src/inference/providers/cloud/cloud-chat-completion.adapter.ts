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

type WireToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

type WireMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: WireToolCall[] }
  | { role: 'tool'; content: string; tool_call_id: string };

/**
 * OpenAI chat format. Our history keeps tool names, not call ids, so ids are
 * made up here and each tool result takes the next open call's id.
 */
export function toWireMessages(
  systemPrompt: string,
  messages: ChatMessage[],
): WireMessage[] {
  const out: WireMessage[] = [{ role: 'system', content: systemPrompt }];
  let open: { id: string; name: string }[] = [];
  messages.forEach((m, i) => {
    if (m.role === 'assistant') {
      const calls = (m.toolCalls ?? []).map((call, j) => ({
        id: `call_${i}_${j}`,
        type: 'function' as const,
        function: {
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        },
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
      if (call) {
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
    out.push({
      role: m.role === 'system' ? 'system' : 'user',
      content: m.content,
    });
  });
  return out;
}

function decodingParams(endpoint: CloudEndpoint, decoding?: DecodingOptions) {
  const params: Record<string, number> = {};
  const max = decoding?.num_predict;
  if (max && max > 0) {
    if (endpoint.via === 'direct' && endpoint.provider === 'openai')
      params.max_completion_tokens = max;
    else params.max_tokens = max;
  }
  const t = decoding?.temperature;
  // OpenAI's reasoning models reject temperature; Anthropic allows 0 to 1.
  if (
    t !== undefined &&
    !(endpoint.via === 'direct' && endpoint.provider === 'openai')
  )
    params.temperature = endpoint.provider === 'anthropic' ? Math.min(t, 1) : t;
  return params;
}

type StreamDelta = {
  content?: string | null;
  tool_calls?: {
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }[];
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

  constructor(config: ConfigService) {
    this.keys = readCloudKeys((name) => config.get<string>(name));
  }

  async *stream(
    req: ChatCompletionRequest,
  ): AsyncIterable<ChatCompletionStreamChunk> {
    const endpoint = req.model
      ? cloudEndpoint(req.model, this.keys)
      : undefined;
    if (!endpoint)
      throw new Error(`No API key on this server for model "${req.model}".`);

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
        messages: toWireMessages(req.systemPrompt, req.messages),
        ...decodingParams(endpoint, req.decoding),
        ...(req.tools?.length
          ? {
              tools: req.tools.map((tool) => ({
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
      signal: req.signal,
    });
    if (!res.ok || !res.body) {
      const text = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(
        `${endpoint.provider} (${endpoint.via}) answered ${res.status}: ${text}`,
      );
    }

    const calls = new Map<number, { name: string; args: string }>();
    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') break;
      let delta: StreamDelta | undefined;
      try {
        const chunk = JSON.parse(data) as {
          choices?: { delta?: StreamDelta }[];
        };
        delta = chunk.choices?.[0]?.delta;
      } catch {
        continue;
      }
      if (!delta) continue;
      for (const call of delta.tool_calls ?? []) {
        const key = call.index ?? calls.size;
        const entry = calls.get(key) ?? { name: '', args: '' };
        entry.name += call.function?.name ?? '';
        entry.args += call.function?.arguments ?? '';
        calls.set(key, entry);
      }
      if (delta.content) yield { delta: delta.content };
    }
    if (calls.size) {
      const toolCalls: ChatToolCall[] = [...calls.values()]
        .filter((c) => c.name)
        .map((c) => ({ name: c.name, arguments: parseArguments(c.args) }));
      if (toolCalls.length) yield { delta: '', toolCalls };
    }
  }
}
