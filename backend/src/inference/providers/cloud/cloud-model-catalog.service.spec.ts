import { ConfigService } from '@nestjs/config';
import { CloudModelCatalogService } from './cloud-model-catalog.service';

const config = (env: Record<string, string>) =>
  ({
    get: (k: string, d?: string) => env[k] ?? d,
  }) as unknown as ConfigService;

const catalog = {
  data: [
    {
      id: 'anthropic/claude-sonnet-5.5',
      name: 'Anthropic: Claude Sonnet 5.5',
      pricing: { prompt: '0.000002', completion: '0.00001' },
      supported_parameters: ['tools', 'temperature'],
    },
    {
      id: 'google/gemini-4-neon',
      name: 'Google: Gemini 4 Neon',
      pricing: { prompt: '0.000003', completion: '0.000015' },
      supported_parameters: ['tools'],
    },
  ],
};

describe('CloudModelCatalogService', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('lists nothing and fetches nothing without keys', async () => {
    const service = new CloudModelCatalogService(config({}));
    expect(await service.listChatModels()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists callable models the catalog has, with prices per million', async () => {
    fetchMock.mockResolvedValue(Response.json(catalog));
    const service = new CloudModelCatalogService(
      config({
        ANTHROPIC_API_KEY: 'k',
        PAID_CHAT_MODELS:
          'anthropic/claude-sonnet-5.5, anthropic/claude-gone-1, google/gemini-4-neon, qwen:1b',
      }),
    );
    expect(await service.listChatModels()).toEqual([
      {
        id: 'anthropic/claude-sonnet-5.5',
        label: 'Claude Sonnet 5.5',
        tier: 'paid',
        provider: 'anthropic',
        supportsTools: true,
        pricePerMillion: { input: 2, output: 10 },
      },
    ]);
    expect(service.enabledProviders()).toEqual(['anthropic']);
  });

  it('still lists models by id when the catalog is down', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const service = new CloudModelCatalogService(
      config({
        OPENROUTER_API_KEY: 'k',
        PAID_CHAT_MODELS: 'google/gemini-4-neon',
      }),
    );
    expect(await service.listChatModels()).toEqual([
      {
        id: 'google/gemini-4-neon',
        label: 'gemini-4-neon',
        tier: 'paid',
        provider: 'google',
        supportsTools: true,
      },
    ]);
  });

  it('skips variant ids and does not refetch right after a failure', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const service = new CloudModelCatalogService(
      config({
        OPENROUTER_API_KEY: 'k',
        PAID_CHAT_MODELS: 'anthropic/claude-x:thinking, google/gemini-4-neon',
      }),
    );
    expect((await service.listChatModels()).map((m) => m.id)).toEqual([
      'google/gemini-4-neon',
    ]);
    await service.listChatModels();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
