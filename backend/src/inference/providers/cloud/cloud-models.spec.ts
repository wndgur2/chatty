import { cloudEndpoint, cloudProviderOf, directModelId } from './cloud-models';

describe('cloud models', () => {
  it('knows paid model ids by their company prefix', () => {
    expect(cloudProviderOf('openai/gpt-6.2-sol')).toBe('openai');
    expect(cloudProviderOf('qwen2.5:1.5b')).toBeUndefined();
    expect(cloudProviderOf('hf.co/x/y')).toBeUndefined();
  });

  it("uses the company's own key first, then OpenRouter", () => {
    const keys = { openrouter: 'or', anthropic: 'an' };
    expect(cloudEndpoint('anthropic/claude-sonnet-5.5', keys)).toMatchObject({
      via: 'direct',
      apiKey: 'an',
      model: 'claude-sonnet-5-5',
    });
    expect(cloudEndpoint('google/gemini-4-neon', keys)).toMatchObject({
      via: 'openrouter',
      apiKey: 'or',
      model: 'google/gemini-4-neon',
    });
    expect(cloudEndpoint('openai/gpt-6.2-sol', {})).toBeUndefined();
  });

  it('turns OpenRouter ids into direct ids', () => {
    expect(directModelId('anthropic/claude-opus-5.5')).toBe('claude-opus-5-5');
    expect(directModelId('openai/gpt-6.2-sol')).toBe('gpt-6.2-sol');
  });
});
