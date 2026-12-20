import {
  modelLabel,
  OllamaModelCatalogAdapter,
} from './ollama-model-catalog.adapter';

describe('OllamaModelCatalogAdapter', () => {
  const config = (env: Record<string, string>) => ({
    get: (k: string, d?: string) => env[k] ?? d,
  });

  it('lists chat models and leaves out embedding models', async () => {
    const ollama = {
      list: jest.fn().mockResolvedValue({
        models: [
          {
            name: 'all-minilm:latest',
            size: 45,
            details: { family: 'bert' },
            capabilities: ['embedding'],
          },
          {
            name: 'qwen2.5:1.5b',
            size: 986,
            details: { family: 'qwen2' },
            capabilities: ['completion', 'tools'],
          },
          {
            name: 'gemma3:4b',
            size: 3300,
            details: { family: 'gemma3' },
            capabilities: ['completion', 'vision'],
          },
          {
            name: 'nomic-embed-text:latest',
            size: 270,
            details: { family: 'nomic-bert' },
          },
        ],
      }),
    };
    const adapter = new OllamaModelCatalogAdapter(
      ollama as never,
      config({ OLLAMA_CHAT_MODEL: 'qwen2.5:1.5b' }) as never,
    );

    expect(await adapter.listChatModels()).toEqual([
      {
        id: 'gemma3:4b',
        label: 'Gemma3 4B',
        sizeBytes: 3300,
        supportsTools: false,
      },
      {
        id: 'qwen2.5:1.5b',
        label: 'Qwen2.5 1.5B',
        sizeBytes: 986,
        supportsTools: true,
      },
    ]);
    expect(adapter.defaultChatModel()).toBe('qwen2.5:1.5b');
  });

  it('makes readable labels', () => {
    expect(modelLabel('llama3.2:latest')).toBe('Llama3.2');
    expect(modelLabel('hf.co/org/Gemma-GGUF:Q4_K_M')).toBe('Gemma-GGUF Q4_K_M');
  });
});
