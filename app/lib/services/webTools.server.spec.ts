import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webFetch, webSearch } from './webTools.server';

afterEach(() => vi.unstubAllGlobals());

/** An llms.txt-style page: Markdown structure plus HTML examples that must survive verbatim. */
const PLAIN_TEXT_PAGE = [
  '# Building an app',
  '',
  '> Short summary of the platform.',
  '',
  '## Example',
  '',
  '```html',
  '<!doctype html>',
  '<title>Times tables</title>',
  '<style>body { margin: 0; }</style>',
  '<script>console.log("start");</script>',
  '```',
  '',
].join('\n');

function servePage(body: string, contentType: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { headers: { 'Content-Type': contentType } })),
  );
}

describe('webFetch', () => {
  it('returns a plain-text page verbatim, keeping line breaks and embedded HTML examples', async () => {
    servePage(PLAIN_TEXT_PAGE, 'text/plain; charset=utf-8');

    const result = await webFetch('https://example.com/llms.txt');

    expect(result.content).toBe(PLAIN_TEXT_PAGE);
    expect(result.title).toBe('');
    expect(result.truncated).toBe(false);
  });

  it('accepts Markdown pages as plain text', async () => {
    servePage(PLAIN_TEXT_PAGE, 'text/markdown; charset=utf-8');

    await expect(webFetch('https://example.com/llms.txt')).resolves.toMatchObject({ content: PLAIN_TEXT_PAGE });
  });

  it('reads a long page completely through consecutive nextOffset windows', async () => {
    const page = Array.from({ length: 2_000 }, (_, index) => `line ${index}`).join('\n');
    servePage(page, 'text/plain');

    const windows: string[] = [];

    let offset: number | undefined = 0;

    while (offset !== undefined) {
      const result = await webFetch('https://example.com/llms.txt', offset);

      expect(result.content.length).toBeLessThanOrEqual(8_000);
      expect(result.truncated).toBe(result.nextOffset !== undefined);
      windows.push(result.content);
      offset = result.nextOffset;
    }

    expect(windows).toHaveLength(3);
    expect(windows.join('')).toBe(page);
  });

  it('still extracts readable text and the title from HTML pages', async () => {
    servePage(
      '<html><head><title>Docs</title><style>p{}</style></head><body><p>Hello\n  <b>world</b></p></body></html>',
      'text/html',
    );

    await expect(webFetch('https://example.com/')).resolves.toMatchObject({
      title: 'Docs',
      content: 'Docs Hello world',
      truncated: false,
    });
  });
});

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
