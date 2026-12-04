import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { toast } from 'react-toastify';
import { afterEach, expect, it, vi } from 'vitest';
import { usePromptEnhancer } from './usePromptEnhancer';
import { enhancerRequestSchema } from '~/lib/.server/api/schemas';

vi.mock('react-toastify', () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('ignores a superseded response and preserves user edits after reset', async () => {
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  const third = Promise.withResolvers<Response>();

  const fetchMock = vi
    .fn<(_url: string, init: RequestInit) => Promise<Response>>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise);
  vi.stubGlobal('fetch', fetchMock);

  const provider = { name: 'test', staticModels: [] };
  const { result } = renderHook(usePromptEnhancer);
  const setInput = vi.fn();

  let firstRequest!: Promise<void>;
  let secondRequest!: Promise<void>;

  act(() => {
    firstRequest = result.current.enhancePrompt('first draft', setInput, 'test', provider);
    secondRequest = result.current.enhancePrompt('second draft', setInput, 'test', provider);
  });
  expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);

  await act(async () => {
    first.resolve(new Response('stale output'));
    await firstRequest;
  });
  expect(setInput).not.toHaveBeenCalled();
  expect(result.current.enhancingPrompt).toBe(true);

  await act(async () => {
    second.resolve(new Response('new output'));
    await secondRequest;
  });
  expect(setInput).toHaveBeenCalledExactlyOnceWith('new output');
  expect(result.current.promptEnhanced).toBe(true);

  let body!: ReadableStreamDefaultController<Uint8Array>;
  third.resolve(
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          body = controller;
          controller.enqueue(new TextEncoder().encode('partial'));
        },
      }),
    ),
  );

  let thirdRequest!: Promise<void>;
  await act(async () => {
    thirdRequest = result.current.enhancePrompt('third draft', setInput, 'test', provider);
  });
  expect(setInput).toHaveBeenLastCalledWith('partial');

  act(() => result.current.resetEnhancer());
  expect(fetchMock.mock.calls[2][1].signal?.aborted).toBe(true);

  await act(async () => {
    body.error(new Error('Stream interrupted'));
    await thirdRequest;
  });
  expect(setInput).toHaveBeenCalledTimes(2);
  expect(result.current.enhancingPrompt).toBe(false);
  expect(result.current.promptEnhanced).toBe(false);
});

it('aborts a stalled response and clears the busy state', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (_url: string, { signal }: RequestInit) =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          start(controller) {
            signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          },
        }),
      ),
    ),
  );

  const { result } = renderHook(usePromptEnhancer);
  const setInput = vi.fn();

  let request!: Promise<void>;

  await act(async () => {
    request = result.current.enhancePrompt('draft', setInput, 'test', { name: 'test', staticModels: [] });
  });
  expect(result.current.enhancingPrompt).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
    await request;
  });
  expect(result.current.enhancingPrompt).toBe(false);
  expect(result.current.promptEnhanced).toBe(false);
});

it.each([
  ['whitespace', new TextEncoder().encode('   '), undefined],
  ['incomplete UTF-8', Uint8Array.of(0xc3), 'draft'],
  ['leading BOM', new TextEncoder().encode('\uFEFFtext'), '\uFEFFtext'],
])('handles %s without publishing empty or invalid previews', async (_label, content, expected) => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array());
            controller.enqueue(content);
            controller.close();
          },
        }),
      ),
  );

  const { result } = renderHook(usePromptEnhancer);
  const setInput = vi.fn();
  await act(async () => {
    await result.current.enhancePrompt('draft', setInput, 'test', { name: 'test', staticModels: [] });
  });
  expect(setInput.mock.calls).toEqual(expected === undefined ? [] : [[expected]]);
  expect(result.current.promptEnhanced).toBe(expected === '\uFEFFtext');
});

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

it('reports rate limits consistently for HTTP errors and arbitrarily chunked stream markers (6074e37)', async () => {
  const marker = '\u0000bolt-prompt-enhancer-rate-limited\u0000';
  const { result, unmount } = renderHook(usePromptEnhancer);

  try {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: marker.length }), fc.boolean(), async (chunkSize, streamed) => {
        vi.mocked(toast.error).mockClear();

        const draft = `draft ${chunkSize}`;
        const setInput = vi.fn();

        const response = streamed
          ? new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  const bytes = new TextEncoder().encode(marker);

                  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                    controller.enqueue(bytes.slice(offset, offset + chunkSize));
                  }

                  controller.close();
                },
              }),
            )
          : Response.json({ message: 'Too many requests' }, { status: 429 });

        vi.stubGlobal(
          'fetch',
          vi.fn(async () => response),
        );

        await act(async () => {
          await result.current.enhancePrompt(draft, setInput, 'test', { name: 'test', staticModels: [] });
        });

        expect(setInput).toHaveBeenLastCalledWith(draft);
        expect(toast.error).toHaveBeenCalledExactlyOnceWith(
          'Prompt enhancement rate limited. Please try again shortly.',
        );
        expect(result.current.enhancingPrompt).toBe(false);
        expect(result.current.promptEnhanced).toBe(false);
      }),
      { numRuns: 20 },
    );
  } finally {
    unmount();
  }
});
