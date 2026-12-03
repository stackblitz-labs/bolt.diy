import fc from 'fast-check';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loader } from './api.github-template';

describe('GitHub template loader', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('loads public templates with current, legacy, missing or rejected tokens (8f3098e, f65a688, 67d984c)', async () => {
    const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
    const stages = fc.tuple(fc.boolean(), fc.boolean(), fc.boolean());
    const tokenSource = fc.constantFrom('worker', 'server', 'legacy', 'none');

    await fc.assert(
      fc.asyncProperty(name, name, stages, tokenSource, async (repository, branch, rejected, source) => {
        const repo = `fixture/${repository}`;
        const url = `https://api.github.com/repos/${repo}`;
        const branchUrl = `${url}/git/trees/${branch}?recursive=1`;
        const contentsUrl = `${url}/contents/README.md`;
        const urls = [url, branchUrl, contentsUrl];
        const token = 'fixture-token';
        const authorization = source === 'none' ? null : `Bearer ${token}`;
        const authorizationSeen: Array<[string, string | null]> = [];
        vi.stubEnv('GITHUB_TOKEN', source === 'server' ? token : undefined);
        vi.stubEnv('VITE_GITHUB_ACCESS_TOKEN', source === 'legacy' ? token : undefined);

        const responses = [
          { default_branch: branch },
          { tree: [{ type: 'blob', path: 'README.md', size: 6 }] },
          { content: btoa('public') },
        ];
        vi.stubGlobal(
          'fetch',
          vi.fn(async (input: string, init?: RequestInit) => {
            const stage = urls.indexOf(input);
            const authorization = new Headers(init?.headers).get('Authorization');
            authorizationSeen.push([input, authorization]);

            if (stage < 0) {
              throw new Error(`Unexpected fetch: ${input}`);
            }

            return rejected[stage] && authorization
              ? new Response(null, { status: 401 })
              : Response.json(responses[stage]);
          }),
        );

        const response = await loader({
          request: new Request(`http://localhost/api/github-template?repo=${repo}`),
          context: {
            cloudflare: { env: source === 'worker' ? { GITHUB_TOKEN: token } : {}, ctx: { waitUntil: vi.fn() } },
          },
        });

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual([{ name: 'README.md', path: 'README.md', content: 'public' }]);
        expect(authorizationSeen).toEqual(
          urls.flatMap((url, index) =>
            rejected[index] && authorization
              ? [
                  [url, authorization],
                  [url, null],
                ]
              : [[url, authorization]],
          ),
        );
      }),
      {
        examples: [
          ['repo', 'main', [true, true, true], 'worker'],
          ['repo', 'main', [false, false, false], 'legacy'],
          ['repo', 'main', [true, true, true], 'none'],
        ],
        numRuns: 30,
      },
    );
  });

  it('loads a built-in starter through a single default-branch archive request', async () => {
    const zip = new JSZip();
    zip.file('bolt-vite-react-ts-template-HEAD/package.json', '{"scripts":{"dev":"vite"}}');
    zip.file('bolt-vite-react-ts-template-HEAD/.gitignore', 'node_modules');
    zip.file('bolt-vite-react-ts-template-HEAD/binary.png', new Uint8Array([0, 1, 2]));
    zip.file('bolt-vite-react-ts-template-HEAD/large.txt', 'a'.repeat(100_000));
    zip.file('bolt-vite-react-ts-template-HEAD/package-lock.json', 'b'.repeat(100_000));

    const archive = await zip.generateAsync({ type: 'arraybuffer' });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(archive));
    vi.stubGlobal('fetch', fetchMock);

    const response = await loader({
      request: new Request('http://localhost/api/github-template?repo=blueberry-llm/bolt-vite-react-ts-template'),
      context: { cloudflare: { ctx: { waitUntil: () => undefined } } },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      { name: 'package.json', path: 'package.json', content: '{"scripts":{"dev":"vite"}}' },
      { name: '.gitignore', path: '.gitignore', content: 'node_modules' },
      { name: 'package-lock.json', path: 'package-lock.json', content: 'b'.repeat(100_000) },
    ]);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://codeload.github.com/blueberry-llm/bolt-vite-react-ts-template/zip/HEAD',
    );
  });

  it('falls back to a named branch archive if the default archive and GitHub API are unavailable', async () => {
    const zip = new JSZip();
    zip.file('bolt-astro-basic-template-main/package.json', '{"scripts":{"dev":"astro dev"}}');

    const archive = await zip.generateAsync({ type: 'arraybuffer' });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(archive));
    vi.stubGlobal('fetch', fetchMock);

    const response = await loader({
      request: new Request('http://localhost/api/github-template?repo=blueberry-llm/bolt-astro-basic-template'),
      context: { cloudflare: { ctx: { waitUntil: () => undefined } } },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      {
        name: 'package.json',
        path: 'package.json',
        content: '{"scripts":{"dev":"astro dev"}}',
      },
    ]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'https://codeload.github.com/blueberry-llm/bolt-astro-basic-template/zip/refs/heads/main',
    );
  });
});
