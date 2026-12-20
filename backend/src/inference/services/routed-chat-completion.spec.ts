import { RoutedChatCompletion } from './routed-chat-completion';
import { CloudModelError } from '../providers/cloud/cloud-chat-completion.adapter';

async function collect<T>(it: AsyncIterable<T>) {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

async function* chunks(...deltas: string[]) {
  for (const delta of deltas) yield { delta };
  await Promise.resolve();
}

describe('RoutedChatCompletion', () => {
  const setup = () => {
    const ollama = { stream: jest.fn(() => chunks('free answer')) };
    const cloud = { stream: jest.fn(() => chunks('paid answer')) };
    const catalog = {
      priceOf: jest.fn().mockResolvedValue({ input: 2, output: 10 }),
    };
    const credits = {
      charge: jest.fn<Promise<bigint>, [bigint, Record<string, unknown>]>(),
      logChargeFailure: jest.fn(),
    };
    credits.charge.mockResolvedValue(0n);
    return {
      ollama,
      cloud,
      credits,
      router: new RoutedChatCompletion(
        ollama as never,
        cloud as never,
        catalog as never,
        credits as never,
      ),
    };
  };
  const req = { systemPrompt: '', messages: [] };

  it('sends paid ids to the cloud and the rest to Ollama', async () => {
    const { router, ollama, cloud } = setup();
    await collect(
      router.stream({ ...req, model: 'anthropic/claude-haiku-5.5' }),
    );
    expect(cloud.stream).toHaveBeenCalled();
    await collect(router.stream({ ...req, model: 'qwen2.5:1.5b' }));
    await collect(router.stream(req));
    expect(ollama.stream).toHaveBeenCalledTimes(2);
  });

  it('answers with the free model when a paid one fails before any text', async () => {
    const { router, cloud, ollama } = setup();
    cloud.stream.mockImplementation(() => {
      throw new CloudModelError('openai (openrouter) answered 402', true);
    });
    const out = await collect(
      router.stream({
        ...req,
        model: 'openai/gpt-6-luna',
        decoding: { temperature: 0.5 },
      }),
    );
    expect(out).toEqual([{ delta: 'free answer' }]);
    expect(ollama.stream).toHaveBeenCalledWith({
      ...req,
      decoding: { temperature: 0.5 },
    });
  });

  it('does not restart a reply that already showed text', async () => {
    const { router, cloud, ollama } = setup();
    cloud.stream.mockImplementation(async function* () {
      yield { delta: 'half' };
      await Promise.resolve();
      throw new CloudModelError('stream failed', false);
    });
    await expect(
      collect(router.stream({ ...req, model: 'openai/gpt-6-luna' })),
    ).rejects.toThrow('stream failed');
    expect(ollama.stream).not.toHaveBeenCalled();
  });

  const billing = { userId: 7n, chatroomId: 3n };

  it('charges the owner what the provider reported', async () => {
    const { router, cloud, credits } = setup();
    cloud.stream.mockImplementation(async function* () {
      yield { delta: 'hi' };
      await Promise.resolve();
      yield {
        delta: '',
        usage: { inputTokens: 1200, outputTokens: 80, costUsd: 0.0032 },
      };
    });
    await collect(
      router.stream({ ...req, model: 'openai/gpt-6-luna', billing }),
    );
    expect(credits.charge).toHaveBeenCalledWith(7n, {
      model: 'openai/gpt-6-luna',
      chatroomId: 3n,
      inputTokens: 1200,
      outputTokens: 80,
      costUsd: 0.0032,
    });
  });

  it('prices tokens from the catalog when the provider sends no cost', async () => {
    const { router, cloud, credits } = setup();
    cloud.stream.mockImplementation(async function* () {
      yield { delta: 'ok' };
      await Promise.resolve();
      yield {
        delta: '',
        usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
      };
    });
    await collect(
      router.stream({ ...req, model: 'openai/gpt-6-luna', billing }),
    );
    expect(credits.charge.mock.calls[0][1].costUsd).toBeCloseTo(3);
  });

  it('estimates a reply that stopped without token counts', async () => {
    const { router, cloud, credits } = setup();
    cloud.stream.mockImplementation(async function* () {
      yield { delta: 'abcd' };
      await Promise.resolve();
      throw new CloudModelError('stream failed', false);
    });
    await expect(
      collect(
        router.stream({
          systemPrompt: 'xxxxxx',
          messages: [{ role: 'user', content: 'yy' }],
          model: 'openai/gpt-6-luna',
          billing,
        }),
      ),
    ).rejects.toThrow('stream failed');
    expect(credits.charge.mock.calls[0][1]).toMatchObject({
      inputTokens: 4,
      outputTokens: 2,
    });
  });

  it('does not charge when the free model answers instead', async () => {
    const { router, cloud, credits, ollama } = setup();
    cloud.stream.mockImplementation(() => {
      throw new CloudModelError('402', true);
    });
    await collect(
      router.stream({ ...req, model: 'openai/gpt-6-luna', billing }),
    );
    expect(credits.charge).not.toHaveBeenCalled();
    expect(ollama.stream).toHaveBeenCalledWith(req);
  });

  it('does not charge free models', async () => {
    const { router, credits } = setup();
    await collect(router.stream({ ...req, model: 'qwen2.5:1.5b', billing }));
    expect(credits.charge).not.toHaveBeenCalled();
  });
});
