import { afterEach, describe, expect, it, vi } from 'vitest';
import BetterTokenProvider from './bettertoken';

afterEach(() => vi.unstubAllGlobals());

describe('BetterTokenProvider', () => {
  it('fetches dynamic models from the BetterToken OpenAI-compatible endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          { id: 'claude-sonnet-5-6', context_length: 200000 },
          { id: 'kimi-k3.1-pro', context_length: 128000 },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new BetterTokenProvider();
    const models = await provider.getDynamicModels({ BetterToken: 'bt-test-key' });

    expect(fetchMock).toHaveBeenCalledWith('https://bettertoken.ai/v1/models', {
      headers: { Authorization: 'Bearer bt-test-key' },
    });
    expect(models).toEqual([
      {
        name: 'kimi-k3.1-pro',
        label: 'kimi-k3.1-pro',
        provider: 'BetterToken',
        maxTokenAllowed: 128000,
      },
    ]);
  });

  it('throws when API key is missing', async () => {
    const provider = new BetterTokenProvider();
    await expect(provider.getDynamicModels({})).rejects.toThrow('Missing API key configuration for BetterToken provider');
  });
});
