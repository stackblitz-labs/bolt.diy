import { afterEach, describe, expect, it, vi } from 'vitest';
import VutoProvider from './vuto';

afterEach(() => vi.unstubAllGlobals());

describe('Vuto provider', () => {
  it('exposes the static Vuto 2 model with its context and completion limits', () => {
    const provider = new VutoProvider();

    expect(provider.name).toBe('Vuto');
    expect(provider.staticModels).toEqual([
      expect.objectContaining({
        name: 'vuto-2',
        label: 'Vuto 2 (524k context)',
        provider: 'Vuto',
        maxTokenAllowed: 524288,
        maxCompletionTokens: 16384,
      }),
    ]);
  });

  it('fetches dynamic models from the Vuto models endpoint with a bearer token', async () => {
    const fetchMock = vi.fn(async () => Response.json({ data: [{ id: 'vuto-2' }, { id: 'vuto-experimental' }] }));
    vi.stubGlobal('fetch', fetchMock);

    const models = await new VutoProvider().getDynamicModels({ Vuto: 'test-key' });

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://vuto.ai/v2/models', {
      headers: { Authorization: 'Bearer test-key' },
      signal: expect.any(AbortSignal),
    });

    // The static model is filtered out, only unknown ids come back
    expect(models).toEqual([
      expect.objectContaining({
        name: 'vuto-experimental',
        provider: 'Vuto',
        maxTokenAllowed: 524288,
        maxCompletionTokens: 16384,
      }),
    ]);
  });

  it('returns an empty list when no API key is configured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(new VutoProvider().getDynamicModels()).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to an empty list when the models endpoint fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500, statusText: 'Internal Server Error' })),
    );

    await expect(new VutoProvider().getDynamicModels({ Vuto: 'test-key' })).resolves.toEqual([]);
  });

  it('falls back to an empty list when the request throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );

    await expect(new VutoProvider().getDynamicModels({ Vuto: 'test-key' })).resolves.toEqual([]);
  });

  it('builds a chat model instance against the Vuto base URL', () => {
    const model = new VutoProvider().getModelInstance({
      model: 'vuto-2',
      serverEnv: { VUTO_API_KEY: 'test-key' } as any,
    });

    expect(typeof model).toBe('object');
    if (typeof model !== 'object' || model === null) {
      throw new Error('Expected a LanguageModel object');
    }
    expect(model.modelId).toBe('vuto-2');
    expect(model.provider).toBe('openai.chat');
  });

  it('throws when the API key is missing', () => {
    expect(() => new VutoProvider().getModelInstance({ model: 'vuto-2', serverEnv: {} as any })).toThrow(
      'Missing API key for Vuto provider',
    );
  });
});
