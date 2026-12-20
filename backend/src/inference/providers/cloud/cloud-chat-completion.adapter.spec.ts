import { ConfigService } from '@nestjs/config';
import {
  CloudChatCompletionAdapter,
  toWireMessages,
} from './cloud-chat-completion.adapter';

function sse(events: unknown[]): Response {
  const text = events
    .map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`)
    .join('');
  // Split mid-line to check buffering.
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 17));
      controller.enqueue(bytes.slice(17));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

const config = (env: Record<string, string>) =>
  ({ get: (k: string) => env[k] }) as unknown as ConfigService;

async function collect<T>(it: AsyncIterable<T>) {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('CloudChatCompletionAdapter', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('streams text and joins tool call pieces', async () => {
    fetchMock.mockResolvedValue(
      sse([
        { choices: [{ delta: { content: 'Hel' } }] },
        { choices: [{ delta: { content: 'lo' } }] },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'a',
                    function: { name: 'wiki', arguments: '{"q":' },
                  },
                ],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '"cat"}' } }],
              },
            },
          ],
        },
        {
          choices: [],
          usage: { prompt_tokens: 40, completion_tokens: 9, cost: 0.00017 },
        },
        '[DONE]',
      ]),
    );
    const adapter = new CloudChatCompletionAdapter(
      config({ OPENROUTER_API_KEY: 'or-key' }),
    );

    const chunks = await collect(
      adapter.stream({
        model: 'anthropic/claude-sonnet-5.5',
        systemPrompt: 'Be nice',
        messages: [{ role: 'user', content: 'hi' }],
        decoding: { temperature: 1.2, num_predict: 300, repeat_penalty: 1.1 },
        tools: [{ name: 'wiki', description: 'Search' }],
      }),
    );

    expect(chunks).toEqual([
      { delta: 'Hel' },
      { delta: 'lo' },
      {
        delta: '',
        toolCalls: [{ name: 'wiki', arguments: { q: 'cat' }, id: 'a' }],
        usage: { inputTokens: 40, outputTokens: 9, costUsd: 0.00017 },
      },
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer or-key',
    );
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'anthropic/claude-sonnet-5.5',
      stream: true,
      stream_options: { include_usage: true },
      temperature: 1, // Anthropic caps at 1
      max_tokens: 2048, // never below the paid default
    });
    expect(body).not.toHaveProperty('repeat_penalty');
  });

  it('calls OpenAI directly without temperature', async () => {
    fetchMock.mockResolvedValue(
      sse([{ choices: [{ delta: { content: 'ok' } }] }, '[DONE]']),
    );
    const adapter = new CloudChatCompletionAdapter(
      config({ OPENAI_API_KEY: 'oa', PAID_MAX_OUTPUT_TOKENS: '500' }),
    );
    await collect(
      adapter.stream({
        model: 'openai/gpt-6.2-sol',
        systemPrompt: '',
        messages: [],
        decoding: { temperature: 0.2, num_predict: 100 },
      }),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'gpt-6.2-sol',
      max_completion_tokens: 500,
    });
    expect(body).not.toHaveProperty('temperature');
  });

  it('reports a provider error without the key', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"error":"quota"}', { status: 429 }),
    );
    const adapter = new CloudChatCompletionAdapter(
      config({ GEMINI_API_KEY: 'secret-g' }),
    );
    await expect(
      collect(
        adapter.stream({
          model: 'google/gemini-4-neon',
          systemPrompt: '',
          messages: [],
        }),
      ),
    ).rejects.toThrow(/google \(direct\) answered 429/);
  });

  it('fails on an error inside the stream or an empty reply', async () => {
    const adapter = new CloudChatCompletionAdapter(
      config({ OPENROUTER_API_KEY: 'k' }),
    );
    const req = {
      model: 'google/gemini-4-neon',
      systemPrompt: '',
      messages: [],
    };

    fetchMock.mockResolvedValueOnce(
      sse([
        {
          error: { message: 'overloaded' },
          choices: [{ finish_reason: 'error' }],
        },
      ]),
    );
    await expect(collect(adapter.stream(req))).rejects.toMatchObject({
      message: expect.stringContaining('overloaded') as unknown,
      beforeOutput: true,
    });

    fetchMock.mockResolvedValueOnce(sse(['[DONE]']));
    await expect(collect(adapter.stream(req))).rejects.toThrow('empty reply');
  });

  it('keeps the provider call id and extra data for the next round', async () => {
    fetchMock.mockResolvedValue(
      sse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'g-1',
                    function: { name: 'weather', arguments: '{}' },
                    extra_content: { google: { thought_signature: 'sig' } },
                  },
                ],
              },
            },
          ],
        },
      ]),
    );
    const adapter = new CloudChatCompletionAdapter(
      config({ GEMINI_API_KEY: 'g' }),
    );
    const chunks = await collect(
      adapter.stream({
        model: 'google/gemini-4-neon',
        systemPrompt: '',
        messages: [],
        tools: [{ name: 'weather' }],
      }),
    );
    const call = chunks[0].toolCalls![0];
    expect(call).toEqual({
      name: 'weather',
      arguments: {},
      id: 'g-1',
      extra: { google: { thought_signature: 'sig' } },
    });
    expect(
      toWireMessages('', [
        { role: 'assistant', content: '', toolCalls: [call] },
      ])[1],
    ).toMatchObject({
      tool_calls: [
        { id: 'g-1', extra_content: { google: { thought_signature: 'sig' } } },
      ],
    });
  });

  it('refuses a model with no key', async () => {
    const adapter = new CloudChatCompletionAdapter(config({}));
    await expect(
      collect(
        adapter.stream({ model: 'openai/x', systemPrompt: '', messages: [] }),
      ),
    ).rejects.toThrow('No API key');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('toWireMessages', () => {
  it('sends later system notes as a user turn', () => {
    const wire = toWireMessages('sys', [
      { role: 'user', content: 'bye' },
      { role: 'assistant', content: 'See you!' },
      { role: 'system', content: 'Write a short follow-up.' },
    ]);
    expect(wire.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
  });

  it('turns tool turns into text when the request has no tools', () => {
    const wire = toWireMessages(
      'sys',
      [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ name: 'wiki', arguments: { q: 'x' } }],
        },
        { role: 'tool', toolName: 'wiki', content: 'X is a letter' },
      ],
      { withTools: false },
    );
    expect(wire.slice(1)).toEqual([
      { role: 'assistant', content: '[Used tools: wiki({"q":"x"})]' },
      { role: 'user', content: 'Result of wiki:\nX is a letter' },
    ]);
  });

  it('links tool results to the call that asked for them', () => {
    const wire = toWireMessages('sys', [
      { role: 'user', content: 'weather and wiki?' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          { name: 'weather', arguments: { city: 'Seoul' } },
          { name: 'wiki', arguments: { q: 'Seoul' } },
        ],
      },
      { role: 'tool', toolName: 'wiki', content: 'A city' },
      { role: 'tool', toolName: 'weather', content: 'Sunny' },
      { role: 'tool', toolName: 'stray', content: 'late' },
    ]);
    expect(wire[0]).toEqual({ role: 'system', content: 'sys' });
    expect(wire[2]).toMatchObject({
      role: 'assistant',
      tool_calls: [
        {
          id: 'call_1_0',
          function: { name: 'weather', arguments: '{"city":"Seoul"}' },
        },
        { id: 'call_1_1', function: { name: 'wiki' } },
      ],
    });
    expect(wire[3]).toEqual({
      role: 'tool',
      content: 'A city',
      tool_call_id: 'call_1_1',
    });
    expect(wire[4]).toEqual({
      role: 'tool',
      content: 'Sunny',
      tool_call_id: 'call_1_0',
    });
    expect(wire[5]).toEqual({
      role: 'user',
      content: 'Result of stray:\nlate',
    });
  });
});
