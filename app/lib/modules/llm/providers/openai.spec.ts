import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import OpenAIProvider from './openai';

afterEach(() => vi.unstubAllGlobals());

it('reports model-specific completion limits and caps advertised context windows (ff8b0d7, e9e117c)', async () => {
  const family = fc.constantFrom(
    { prefix: 'o1-preview', completion: 32_000 },
    { prefix: 'o1-mini', completion: 65_000 },
    { prefix: 'o3', completion: 100_000 },
    { prefix: 'gpt-4o', completion: 4096 },
    { prefix: 'gpt-4', completion: 8192 },
  );

  await fc.assert(
    fc.asyncProperty(family, fc.integer({ min: 1, max: 2_000_000 }), async ({ prefix, completion }, contextLength) => {
      const id = `${prefix}-regression-fixture`;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ data: [{ id, object: 'model', context_length: contextLength }] })),
      );

      const models = await new OpenAIProvider().getDynamicModels({ OpenAI: 'test' });

      expect(models).toEqual([
        expect.objectContaining({
          name: id,
          maxTokenAllowed: Math.min(contextLength, 1_000_000),
          maxCompletionTokens: completion,
        }),
      ]);
    }),
  );
});
