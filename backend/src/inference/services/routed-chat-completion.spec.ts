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
    return {
      ollama,
      cloud,
      router: new RoutedChatCompletion(ollama as never, cloud as never),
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
});
