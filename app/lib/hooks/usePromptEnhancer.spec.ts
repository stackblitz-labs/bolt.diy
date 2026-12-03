import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import { usePromptEnhancer } from './usePromptEnhancer';
import { enhancerRequestSchema } from '~/lib/.server/api/schemas';

afterEach(() => vi.unstubAllGlobals());

it('sends the selected provider and model and preserves streamed text across byte boundaries (4ac0af4, 9c84880)', async () => {
  const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/);
  const unicode = fc.string({ unit: 'grapheme-composite', maxLength: 24 });
  const { result, unmount } = renderHook(usePromptEnhancer);

  try {
    await fc.assert(
      fc.asyncProperty(
        name,
        name,
        unicode,
        fc.integer({ min: 1, max: 6 }),
        async (providerName, model, suffix, chunkSize) => {
          const provider = { name: providerName, staticModels: [] };
          const prompt = 'Improve this prompt';
          const enhanced = `Résumé ${suffix}`;

          const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => {
            const bytes = new TextEncoder().encode(enhanced);
            return new Response(
              new ReadableStream({
                start(controller) {
                  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                    controller.enqueue(bytes.slice(offset, offset + chunkSize));
                  }

                  controller.close();
                },
              }),
            );
          });
          vi.stubGlobal('fetch', fetchMock);

          const setInput = vi.fn();

          await act(async () => {
            await result.current.enhancePrompt(prompt, setInput, model, provider);
          });

          const [url, request] = fetchMock.mock.calls[0];
          expect(url).toBe('/api/enhancer');
          expect(request.method).toBe('POST');
          expect(enhancerRequestSchema.parse(JSON.parse(request.body as string))).toMatchObject({
            message: prompt,
            model,
            provider,
          });
          expect(setInput).toHaveBeenLastCalledWith(enhanced);
          expect(result.current.enhancingPrompt).toBe(false);
          expect(result.current.promptEnhanced).toBe(true);
        },
      ),
      { examples: [['test', 'test', '', 1]], numRuns: 25 },
    );
  } finally {
    unmount();
  }
});

it('restores the draft when enhancement fails before or during streaming', async () => {
  const { result, unmount } = renderHook(usePromptEnhancer);

  try {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1 }),
        fc.constantFrom('network', 'status', 'stream', 'empty'),
        async (draft, failure) => {
          vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
              if (failure === 'network') {
                throw new TypeError('Network unavailable');
              }

              if (failure === 'status') {
                return Response.json({ error: 'Unavailable' }, { status: 503 });
              }

              if (failure === 'empty') {
                return new Response(null, { status: 204 });
              }

              let started = false;

              return new Response(
                new ReadableStream({
                  pull(controller) {
                    if (started) {
                      controller.error(new Error('Stream interrupted'));
                    } else {
                      started = true;
                      controller.enqueue(new TextEncoder().encode('Partial response'));
                    }
                  },
                }),
              );
            }),
          );

          let currentDraft = draft;

          await act(async () => {
            await result.current.enhancePrompt(draft, (text) => (currentDraft = text), 'test', {
              name: 'test',
              staticModels: [],
            });
          });
          expect(currentDraft).toBe(draft);
          expect(result.current.enhancingPrompt).toBe(false);
          expect(result.current.promptEnhanced).toBe(false);
        },
      ),
      {
        examples: [
          ['test', 'network'],
          ['test', 'status'],
          ['test', 'stream'],
          ['test', 'empty'],
        ],
        numRuns: 25,
      },
    );
  } finally {
    unmount();
  }
});
