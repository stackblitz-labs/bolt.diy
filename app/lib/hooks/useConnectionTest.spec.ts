import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useConnectionTest } from './useConnectionTest';

it('keeps the legacy endpoint callback stable across state updates', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));

  try {
    const { result } = renderHook(() => useConnectionTest({ testEndpoint: '/test', serviceName: 'Test' }));
    const testConnection = result.current.testConnection;

    await act(() => testConnection());
    expect(result.current.testConnection).toBe(testConnection);
    expect(result.current.testResult).toMatchObject({
      status: 'success',
      message: 'Connected successfully to Test as User',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reports missing credentials and preserves the response-based messages', async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }));

  const { result, rerender } = renderHook(({ canTest }) => useConnectionTest({ canTest, request }), {
    initialProps: { canTest: false },
  });

  await act(() => result.current.testConnection());
  expect(request).not.toHaveBeenCalled();
  expect(result.current.testResult).toMatchObject({ status: 'error', message: 'No token available' });

  rerender({ canTest: true });
  await act(() => result.current.testConnection());
  expect(result.current.testResult).toMatchObject({ status: 'error', message: 'Connection failed: 401' });
});

it('keeps the newest result when an earlier test finishes later', async () => {
  const earlier = Promise.withResolvers<Response>();
  const later = Promise.withResolvers<Response>();
  const request = vi.fn().mockReturnValueOnce(earlier.promise).mockReturnValueOnce(later.promise);
  const { result } = renderHook(() => useConnectionTest({ canTest: true, request }));

  let first!: Promise<void>;
  let second!: Promise<void>;

  act(() => {
    first = result.current.testConnection();
    second = result.current.testConnection();
  });
  expect(result.current.isTestingConnection).toBe(true);

  await act(async () => {
    later.resolve(new Response(null, { status: 204 }));
    await second;
  });
  await act(async () => {
    earlier.reject(new Error('offline'));
    await first;
  });
  expect(result.current.testResult).toMatchObject({ status: 'success', message: 'Connection successful' });
});
