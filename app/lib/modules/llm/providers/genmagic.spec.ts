import { afterEach, describe, expect, it, vi } from 'vitest';
import GenMagicProvider from './genmagic';

afterEach(() => vi.unstubAllGlobals());

describe('GenMagic provider', () => {
  it('filters to text models and marks :free models accurately', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          data: [
            {
              id: 'google/gemma-4-31b-it:free',
              name: 'Gemma 4 31B (free)',
              category: 'text',
              context_length: 131072,
              max_output_tokens: 32768,
              pricing: { prompt_usd_per_million: 0, completion_usd_per_million: 0 },
            },
            {
              id: 'anthropic/claude-sonnet-5.5',
              name: 'Claude Sonnet 5.5',
              category: 'text',
              context_length: 200000,
              max_output_tokens: 64000,
              pricing: { prompt_usd_per_million: 3, completion_usd_per_million: 15 },
            },
            {
              id: 'google/veo-3.1-lite',
              name: 'Veo 3.1 Lite',
              category: 'video',
              output_modalities: ['video'],
            },
          ],
        }),
      ),
    );

    const models = await new GenMagicProvider().getDynamicModels();
    expect(models).toHaveLength(2);
    expect(models.find((m) => m.name === 'google/gemma-4-31b-it:free')?.isFree).toBe(true);
    expect(models.find((m) => m.name === 'anthropic/claude-sonnet-5.5')?.isFree).toBe(false);
    expect(models.find((m) => m.name === 'anthropic/claude-sonnet-5.5')?.label).toContain('in:$3.00 out:$15.00');
  });

  it('throws when API key is missing for getModelInstance', () => {
    const provider = new GenMagicProvider();
    expect(() =>
      provider.getModelInstance({
        model: 'anthropic/claude-sonnet-5.5',
        serverEnv: {} as Env,
      }),
    ).toThrow('Missing API key for GenMagic provider');
  });
});
