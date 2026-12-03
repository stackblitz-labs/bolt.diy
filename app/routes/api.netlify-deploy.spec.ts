import fc from 'fast-check';
import type { ActionFunctionArgs } from 'react-router';
import { expect, it, vi } from 'vitest';
import { action } from './api.netlify-deploy';

it('uses UTF-8 file digests, uploads every encoded path, and returns the ready deployment URL (c63732d, 409696f, 23c22c5)', async () => {
  const name = fc.stringMatching(/^[a-z][a-z0-9]{0,12}$/);
  const content = fc.string({ unit: 'grapheme-composite', maxLength: 48 });
  const files = fc.uniqueArray(fc.tuple(name, content), { selector: ([name]) => name, minLength: 1, maxLength: 5 });

  await fc.assert(
    fc.asyncProperty(files, fc.boolean(), async (entries, leadingSlash) => {
      const inputs = entries.map(
        ([name, content]) => [`${leadingSlash ? '/' : ''}assets/${name} é.txt`, content] as const,
      );

      const expectedDigests = Object.fromEntries(
        await Promise.all(
          entries.map(async ([name, body]) => {
            const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(body));
            return [`/assets/${name} é.txt`, Buffer.from(digest).toString('hex')];
          }),
        ),
      );

      const siteUrl = 'https://api.netlify.com/api/v1/sites/test-site';
      const deployUrl = `${siteUrl}/deploys/test-deploy`;
      const hostedUrl = 'https://example.netlify.app';
      const uploads: Array<[string, unknown]> = [];

      let requestDigests: unknown;
      let poll = 0;

      vi.useFakeTimers();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          if (url === siteUrl) {
            return Response.json({ id: 'test-site', name: 'test', url: hostedUrl });
          }

          if (url === `${siteUrl}/deploys`) {
            requestDigests = JSON.parse(init!.body as string).files;
            return Response.json({ id: 'test-deploy' });
          }

          if (url === deployUrl) {
            return Response.json({
              id: 'test-deploy',
              ssl_url: hostedUrl,
              state: poll++ === 0 ? 'prepared' : 'ready',
              required: [],
            });
          }

          if (init?.method === 'PUT') {
            uploads.push([new URL(url).pathname, init.body]);
            return new Response(null, { status: 200 });
          }

          throw new Error(`Unexpected deployment request: ${url}`);
        }),
      );

      try {
        const request = new Request('http://localhost/api/netlify-deploy', {
          method: 'POST',
          body: JSON.stringify({
            siteId: 'test-site',
            chatId: 'test-chat',
            token: 'fixture',
            files: Object.fromEntries(inputs),
          }),
        });

        const pending = action({ request } as ActionFunctionArgs);
        await vi.runAllTimersAsync();

        const response = await pending;

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
          success: true,
          deploy: { state: 'ready', url: hostedUrl },
        });
        expect(requestDigests).toEqual(expectedDigests);
        expect(uploads).toEqual(
          entries.map(([name, body]) => [`/api/v1/deploys/test-deploy/files/assets/${name}%20%C3%A9.txt`, body]),
        );
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    }),
    { numRuns: 25 },
  );
});
