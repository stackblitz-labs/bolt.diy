import { createStaticHandler, RouterContextProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { action } from './api.web-search';
import routes from '~/routes';

const route = routes.find(({ file }) => file === 'routes/api.web-search.ts');

if (!route?.path) {
  throw new Error('The web search API must be registered in the route manifest');
}

const { queryRoute } = createStaticHandler([{ path: route.path, action }]);

function postWebTool(body: unknown) {
  const request = new Request('http://localhost/api/web-search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  return queryRoute(request, {
    requestContext: Object.assign(new RouterContextProvider(), { clientAddress: '127.0.0.1' }),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('web fetch API route', () => {
  it('returns the window of the page that starts at the requested offset', async () => {
    const page = `${'a'.repeat(8_000)}${'b'.repeat(100)}`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'Content-Type': 'text/plain' } })),
    );

    const response = await postWebTool({ url: 'https://example.com/llms.txt', offset: 8_000 });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { content: 'b'.repeat(100), truncated: false },
    });
  });

  it('rejects a negative offset before fetching anything', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);

    const response = await postWebTool({ url: 'https://example.com/llms.txt', offset: -1 });

    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});
