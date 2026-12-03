import fc from 'fast-check';
import { expect, it, vi } from 'vitest';

const { searchOnMainThread } = vi.hoisted(() => ({ searchOnMainThread: vi.fn() }));
vi.mock('./ripgrep', () => ({ searchWithRipgrep: searchOnMainThread }));

it('continues serving searches on the main thread after a worker fails to start (79462a0)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.string({ minLength: 1 }), { minLength: 2, maxLength: 6 }),
      fc.boolean(),
      async (queries, constructorFails) => {
        vi.resetModules();
        searchOnMainThread.mockReset();

        const attempted = vi.fn();
        const terminate = vi.fn();

        class FailingWorker {
          onerror?: (event: { message: string }) => void;
          terminate = terminate;

          constructor() {
            attempted();

            if (constructorFails) {
              throw new Error('Worker unavailable');
            }
          }

          postMessage() {
            queueMicrotask(() => this.onerror?.({ message: 'Module load failed' }));
          }
        }

        vi.stubGlobal('Worker', FailingWorker);

        try {
          const { searchWithRipgrep } = await import('./ripgrepClient');

          for (const query of queries) {
            const request = { query, files: {}, projectRoot: '/home/project', limit: 2 };
            const result = { matches: [], resultCount: 0, truncated: false, exitCode: 1 };
            const { signal } = new AbortController();
            searchOnMainThread.mockResolvedValueOnce(result);

            await expect(searchWithRipgrep(request, signal)).resolves.toBe(result);
            expect(searchOnMainThread).toHaveBeenLastCalledWith({ ...request, signal });
          }

          expect(attempted).toHaveBeenCalledTimes(1);
          expect(terminate).toHaveBeenCalledTimes(constructorFails ? 0 : 1);
          expect(searchOnMainThread).toHaveBeenCalledTimes(queries.length);
        } finally {
          vi.unstubAllGlobals();
        }
      },
    ),
    { numRuns: 25 },
  );
});
