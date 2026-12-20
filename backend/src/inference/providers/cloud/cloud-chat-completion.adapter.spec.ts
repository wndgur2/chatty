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
      { delta: '', toolCalls: [{ name: 'wiki', arguments: { q: 'cat' } }] },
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
      temperature: 1, // Anthropic caps at 1
      max_tokens: 300,
    });
    expect(body).not.toHaveProperty('repeat_penalty');
  });

  it('calls OpenAI directly without temperature', async () => {
    fetchMock.mockResolvedValue(sse(['[DONE]']));
    const adapter = new CloudChatCompletionAdapter(
      config({ OPENAI_API_KEY: 'oa' }),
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
      max_completion_tokens: 100,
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
