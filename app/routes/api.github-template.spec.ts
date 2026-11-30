import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loader } from './api.github-template';

describe('GitHub template loader', () => {
  afterEach(() => vi.unstubAllGlobals());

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
