import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import { webSearch } from './webTools.server';

afterEach(() => vi.unstubAllGlobals());

it('follows supported search redirects and stops at the allowed redirect count (0e6514b)', async () => {
  const redirect = fc.constantFrom(301, 302, 303, 307, 308);
  const query = fc.stringMatching(/^[a-z][a-z0-9]{0,24}$/);

  await fc.assert(
    fc.asyncProperty(query, fc.array(redirect, { maxLength: 6 }), async (query, redirects) => {
      let next = 0;

      const fetchMock = vi.fn(async (_input: URL) => {
        if (next < redirects.length) {
          const status = redirects[next++];
          return new Response(null, { status, headers: { Location: `/html/?step=${next}` } });
        }

        return new Response(
          '<div class="result"><a class="result__a" href="https://example.com/article">Example result</a></div>',
          { headers: { 'Content-Type': 'text/html' } },
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      if (redirects.length > 4) {
        await expect(webSearch(query)).rejects.toThrow(/redirected too many times/);
        expect(fetchMock).toHaveBeenCalledTimes(5);
      } else {
        await expect(webSearch(query)).resolves.toEqual([
          expect.objectContaining({ title: 'Example result', url: 'https://example.com/article' }),
        ]);
        expect(fetchMock).toHaveBeenCalledTimes(redirects.length + 1);
      }

      expect(fetchMock.mock.calls[0][0].searchParams.get('q')).toBe(query);
      expect(fetchMock.mock.calls.map(([url]) => url.searchParams.get('step'))).toEqual([
        null,
        ...redirects.slice(0, 4).map((_, index) => String(index + 1)),
      ]);
    }),
    {
      examples: [
        ['query', [301, 302, 303, 307]],
        ['query', [301, 302, 303, 307, 308]],
      ],
      numRuns: 30,
    },
  );
});
