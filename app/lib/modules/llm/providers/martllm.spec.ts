import { afterEach, describe, expect, it, vi } from 'vitest';
import MartLLMProvider from './martllm';

afterEach(() => vi.unstubAllGlobals());

describe('MartLLM model catalog', () => {
  it('returns no dynamic models without an API key', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await new MartLLMProvider().getDynamicModels()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists text models from the catalog and skips ones already in the static list', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          {
            id: 'moonshotai/kimi-k3',
            display_name: 'Kimi K3',
            context_length: 1000000,
            max_output_tokens: 131072,
            output_modalities: ['text'],
          },
          { id: 'deepseek/deepseek-v4.1-flash', output_modalities: ['text'], context_length: 1048576 },
          { id: 'some/image-model', output_modalities: ['image'], context_length: 1000 },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const models = await new MartLLMProvider().getDynamicModels({ MartLLM: 'ull_test' });

    expect(fetchMock.mock.calls[0][0]).toBe('https://api.martllm.com/v1/models');
    expect(models).toEqual([
      {
        name: 'moonshotai/kimi-k3',
        label: 'Kimi K3 (moonshotai/kimi-k3)',
        provider: 'MartLLM',
        maxTokenAllowed: 1000000,
        maxCompletionTokens: 131072,
      },
    ]);
  });
});
