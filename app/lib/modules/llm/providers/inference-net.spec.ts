import { afterEach, describe, expect, it, vi } from 'vitest';
import InferenceNetProvider from './inference-net';

afterEach(() => vi.unstubAllGlobals());

describe('InferenceNetProvider', () => {
  it('fetches dynamic models, filters static duplicates and non-text models, and preserves token limits', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          data: [
            {
              id: 'deepseek-v4.1-flash-1017',
              context_length: 1040000,
              max_output_tokens: 393216,
              output_modalities: ['text'],
            },
            {
              id: 'qwen3.7-plus',
              context_length: 262144,
              max_output_tokens: 32768,
              output_modalities: ['text'],
            },
            {
              id: 'audio-only-model',
              context_length: 32768,
              output_modalities: ['audio'],
            },
          ],
        }),
      ),
    );

    const provider = new InferenceNetProvider();
    const models = await provider.getDynamicModels({ 'Inference.net': 'test-key' });

    expect(models).toEqual([
      {
        name: 'qwen3.7-plus',
        label: 'qwen3.7-plus (Dynamic)',
        provider: 'Inference.net',
        maxTokenAllowed: 262144,
        maxCompletionTokens: 32768,
      },
    ]);
  });

  it('returns an empty list when no API key is configured', async () => {
    const provider = new InferenceNetProvider();
    const models = await provider.getDynamicModels({}, undefined, {});
    expect(models).toEqual([]);
  });

  it('throws when getModelInstance is called without an API key', () => {
    const provider = new InferenceNetProvider();
    expect(() =>
      provider.getModelInstance({
        model: 'deepseek-v4.1-flash-1017',
        serverEnv: {} as Env,
        apiKeys: {},
      }),
    ).toThrow('Missing API key for Inference.net provider');
  });
});
