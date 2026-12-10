import { afterEach, describe, expect, it, vi } from 'vitest';
import BF16Provider from './bf16';

afterEach(() => vi.unstubAllGlobals());

describe('BF16 provider', () => {
  it('exposes bundled 1M-context uncensored static models', () => {
    const provider = new BF16Provider();
    expect(provider.name).toBe('BF16');
    expect(provider.config.apiTokenKey).toBe('BF16_API_KEY');
    expect(provider.staticModels.length).toBeGreaterThanOrEqual(6);
    expect(provider.staticModels.some((m) => m.name === 'deepseek/deepseek-v4.1-flash-uncensored')).toBe(true);
    expect(provider.staticModels.some((m) => m.name === 'qwen/qwen4-35b-a3b-uncensored')).toBe(true);
  });

  it('fetches dynamic models from /v1/models and deduplicates static entries', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          {
            id: 'deepseek/deepseek-v4.1-flash-uncensored',
            name: 'DeepSeek V4.1 Flash (Uncensored)',
            context_window: 1048576,
            max_output_tokens: 130000,
          },
          {
            id: 'bf16/auto:coding',
            name: 'Smart Router (Coding)',
            context_window: 1048576,
            max_output_tokens: 65536,
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new BF16Provider();
    const models = await provider.getDynamicModels({ BF16: 'sk-bf16-v1-test' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.bf16.ai/v1/models');
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      name: 'bf16/auto:coding',
      provider: 'BF16',
      maxTokenAllowed: 1048576,
      maxCompletionTokens: 65536,
    });
  });

  it('throws when creating a model instance without an API key', () => {
    const provider = new BF16Provider();
    expect(() =>
      provider.getModelInstance({
        model: 'deepseek/deepseek-v4.1-flash-uncensored',
        serverEnv: {} as Env,
      }),
    ).toThrow('Missing API key for BF16 provider');
  });

  it('creates an OpenAI-compatible language model instance when API key is set', () => {
    const provider = new BF16Provider();

    const instance = provider.getModelInstance({
      model: 'deepseek/deepseek-v4.1-flash-uncensored',
      serverEnv: { BF16_API_KEY: 'sk-bf16-v1-test' } as unknown as Env,
    });

    expect(instance).toBeDefined();
  });
});
