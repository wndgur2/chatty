import { Test, TestingModule } from '@nestjs/testing';
import {
  ChatGenerationService,
  MAX_TOOL_ROUNDS,
} from './chat-generation.service';
import {
  CHAT_COMPLETION_PORT,
  ChatCompletionPort,
} from '../ports/chat-completion.port';

async function* mockStream(
  chunks: {
    delta: string;
    toolCalls?: { name: string; arguments: Record<string, unknown> }[];
  }[],
) {
  for (const c of chunks) {
    yield await Promise.resolve(c);
  }
}

async function* failingStream(message: string) {
  await Promise.resolve();
  if (message) throw new Error(message);
  yield { delta: '' };
}

describe('ChatGenerationService', () => {
  let service: ChatGenerationService;
  const streamMock: jest.MockedFunction<ChatCompletionPort['stream']> =
    jest.fn();
  const mockChatCompletionPort: ChatCompletionPort = {
    stream: streamMock,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGenerationService,
        { provide: CHAT_COMPLETION_PORT, useValue: mockChatCompletionPort },
      ],
    }).compile();

    service = module.get<ChatGenerationService>(ChatGenerationService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('concatenates streamed chunks and invokes onChunk', async () => {
    streamMock.mockReturnValue(
      mockStream([{ delta: 'hel' }, { delta: 'lo' }, { delta: '' }]),
    );
    const onChunk = jest.fn();

    const full = await service.generate(
      [{ role: 'user', content: 'hi' }],
      'sys',
      onChunk,
    );

    expect(full).toBe('hello');
    expect(onChunk).toHaveBeenCalledWith('hel');
    expect(onChunk).toHaveBeenCalledWith('hello');
    expect(streamMock).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: 'user', content: 'hi' }],
        systemPrompt: 'sys',
      }),
    );
  });

  it('passes proactive decoding options when proactive option is true', async () => {
    streamMock.mockReturnValue(mockStream([{ delta: 'x' }]));

    await service.generate([], 'prompt', undefined, {
      proactive: true,
      creativity: 1.2,
    });

    expect(streamMock).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [],
        systemPrompt: 'prompt',
        decoding: {
          temperature: 0.4,
          repeat_penalty: 1.12,
          num_predict: 140,
        },
      }),
    );
  });

  describe('with tools', () => {
    const definitions = [{ name: 'weather__get_forecast', description: 'w' }];

    it('runs requested tools and feeds results back until the model answers', async () => {
      streamMock
        .mockReturnValueOnce(
          mockStream([
            {
              delta: '',
              toolCalls: [
                {
                  name: 'weather__get_forecast',
                  arguments: { location: 'Seoul' },
                },
              ],
            },
          ]),
        )
        .mockReturnValueOnce(
          mockStream([{ delta: 'Sunny, ' }, { delta: '20C' }]),
        );
      const execute = jest.fn().mockResolvedValue('{"temp":20}');
      const onChunk = jest.fn();

      const full = await service.generate(
        [{ role: 'user', content: 'weather?' }],
        'sys',
        onChunk,
        { tools: { definitions, execute } },
      );

      expect(full).toBe('Sunny, 20C');
      expect(execute).toHaveBeenCalledWith('weather__get_forecast', {
        location: 'Seoul',
      });
      expect(streamMock).toHaveBeenCalledTimes(2);
      expect(streamMock.mock.calls[0][0].tools).toEqual(definitions);
      expect(streamMock.mock.calls[1][0].messages).toEqual([
        { role: 'user', content: 'weather?' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { name: 'weather__get_forecast', arguments: { location: 'Seoul' } },
          ],
        },
        {
          role: 'tool',
          toolName: 'weather__get_forecast',
          content: '{"temp":20}',
        },
      ]);
      expect(onChunk).toHaveBeenLastCalledWith('Sunny, 20C');
    });

    it('passes the buddy model and creativity to the provider', async () => {
      streamMock.mockReturnValueOnce(mockStream([{ delta: 'ok' }]));

      await service.generate([], 'sys', undefined, {
        model: 'qwen2.5:3b',
        creativity: 0.2,
      });

      expect(streamMock.mock.calls[0][0]).toMatchObject({
        model: 'qwen2.5:3b',
      });
      expect(streamMock.mock.calls[0][0].decoding?.temperature).toBe(0.2);
    });

    it('adds the reminder after each tool result', async () => {
      streamMock
        .mockReturnValueOnce(
          mockStream([
            { delta: '', toolCalls: [{ name: 'wiki__search', arguments: {} }] },
          ]),
        )
        .mockReturnValueOnce(mockStream([{ delta: '답' }]));
      const execute = jest.fn().mockResolvedValue('{"top":"x"}');

      await service.generate([], 'sys', undefined, {
        tools: { definitions, execute },
        toolResultReminder: 'Reply in Korean.',
      });

      expect(streamMock.mock.calls[1][0].messages.at(-1)).toEqual({
        role: 'tool',
        toolName: 'wiki__search',
        content: '{"top":"x"}\n\n(Reply in Korean.)',
      });
    });

    it('withholds tools after the round limit so the model must answer', async () => {
      const call = {
        delta: '',
        toolCalls: [{ name: 'weather__get_forecast', arguments: {} }],
      };
      streamMock.mockImplementation((req) =>
        req.tools ? mockStream([call]) : mockStream([{ delta: 'final' }]),
      );
      const execute = jest.fn().mockResolvedValue('{}');

      const full = await service.generate([], 'sys', undefined, {
        tools: { definitions, execute },
      });

      expect(full).toBe('final');
      expect(execute).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS);
      expect(streamMock).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS + 1);
    });

    it('falls back to a plain answer when the model does not support tools', async () => {
      streamMock.mockImplementation((req) => {
        if (req.tools) {
          return failingStream('registry/model does not support tools');
        }
        return mockStream([{ delta: 'plain' }]);
      });
      const execute = jest.fn();

      const full = await service.generate([], 'sys', undefined, {
        tools: { definitions, execute },
      });

      expect(full).toBe('plain');
      expect(execute).not.toHaveBeenCalled();
    });

    it('rethrows other errors', async () => {
      streamMock.mockReturnValue(failingStream('connection refused'));

      await expect(
        service.generate([], 'sys', undefined, {
          tools: { definitions, execute: jest.fn() },
        }),
      ).rejects.toThrow('connection refused');
    });
  });
});
