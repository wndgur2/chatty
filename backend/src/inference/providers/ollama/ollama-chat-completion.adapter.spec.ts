/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Ollama } from 'ollama';
import { OllamaChatCompletionAdapter } from './ollama-chat-completion.adapter';
import { OLLAMA_CLIENT } from './ollama-client.provider';

describe('OllamaChatCompletionAdapter', () => {
  let adapter: OllamaChatCompletionAdapter;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OllamaChatCompletionAdapter,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, fallback: string) => fallback),
          },
        },
        {
          provide: OLLAMA_CLIENT,
          useValue: {
            chat: jest.fn(),
          } as unknown as Ollama,
        },
      ],
    }).compile();

    adapter = module.get<OllamaChatCompletionAdapter>(
      OllamaChatCompletionAdapter,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('streams deltas from ollama responses', async () => {
    const ollama = (adapter as any).ollama as { chat: jest.Mock };
    function* stream() {
      yield { message: { content: 'hel' } };
      yield { message: { content: 'lo' } };
      yield { message: {} };
    }
    ollama.chat.mockResolvedValue(stream());

    const chunks: string[] = [];
    for await (const chunk of adapter.stream({
      messages: [{ role: 'user', content: 'hi' }],
      systemPrompt: 'sys',
    })) {
      chunks.push(chunk.delta);
    }

    expect(chunks).toEqual(['hel', 'lo', '']);
    expect(ollama.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'hi' },
        ],
        stream: true,
      }),
    );
  });

  it('maps tools, tool calls and tool results to the ollama format', async () => {
    const ollama = (adapter as any).ollama as { chat: jest.Mock };
    function* stream() {
      yield {
        message: {
          content: '',
          tool_calls: [
            {
              function: {
                name: 'weather__get_forecast',
                arguments: { location: 'Seoul' },
              },
            },
          ],
        },
      };
    }
    ollama.chat.mockResolvedValue(stream());

    const chunks: unknown[] = [];
    for await (const chunk of adapter.stream({
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ name: 'github__list_my_issues', arguments: {} }],
        },
        { role: 'tool', toolName: 'github__list_my_issues', content: '[]' },
      ],
      tools: [
        {
          name: 'weather__get_forecast',
          description: 'Forecast',
          inputSchema: {
            type: 'object',
            properties: { location: { type: 'string' } },
          },
        },
      ],
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      {
        delta: '',
        toolCalls: [
          { name: 'weather__get_forecast', arguments: { location: 'Seoul' } },
        ],
      },
    ]);
    const request = (
      ollama.chat.mock.calls as [{ tools: unknown; messages: unknown }][]
    )[0][0];
    expect(request.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'weather__get_forecast',
          description: 'Forecast',
          parameters: {
            type: 'object',
            properties: { location: { type: 'string' } },
          },
        },
      },
    ]);
    expect(request.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { function: { name: 'github__list_my_issues', arguments: {} } },
        ],
      },
      { role: 'tool', content: '[]', tool_name: 'github__list_my_issues' },
    ]);
  });

  it('does not send a tools field when no tools are given', async () => {
    const ollama = (adapter as any).ollama as { chat: jest.Mock };
    ollama.chat.mockResolvedValue((function* () {})());
    const drained: unknown[] = [];
    for await (const chunk of adapter.stream({
      systemPrompt: 's',
      messages: [],
    })) {
      drained.push(chunk);
    }
    expect(drained).toEqual([]);
    expect(ollama.chat.mock.calls[0][0]).not.toHaveProperty('tools');
  });
});
