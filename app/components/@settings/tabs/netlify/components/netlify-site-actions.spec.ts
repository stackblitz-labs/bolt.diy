import { toast } from 'react-toastify';
import { afterEach, expect, it, vi } from 'vitest';
import { getNetlifySiteActions } from './netlify-site-actions';

vi.mock('react-toastify', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('tries a cache-clearing build before falling back to cache purge', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ plan: 'pro', build_settings: { repo_url: 'https://example.test/repo' } }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);

  const clear = getNetlifySiteActions('test-token', vi.fn()).find((action) => action.name === 'Clear Cache')!;
  await clear.action('test-site');

  expect(fetchMock.mock.calls.map(([url, init]) => [new URL(String(url)).pathname, init?.method])).toEqual([
    ['/api/v1/sites/test-site', undefined],
    ['/api/v1/sites/test-site/builds', 'POST'],
    ['/api/v1/sites/test-site/purge_cache', 'POST'],
  ]);
  expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get('Authorization')).toBe('Bearer test-token');
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ clear_cache: true });
  expect(toast.success).toHaveBeenCalledExactlyOnceWith('Site cache cleared successfully');
});
