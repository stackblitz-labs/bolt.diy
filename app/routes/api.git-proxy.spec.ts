import type { LoaderFunctionArgs } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loader } from './api.git-proxy.$';

describe('api.git-proxy.$ credential log redaction (CWE-532)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('never logs plaintext authorization or x-authorization headers to stdout', async () => {
    const secretBasic = 'Basic Z2l0OmdocF9TRUNSRVRUT0tFTjEyMzQ1';
    const secretBearer = 'Bearer glpat-SECRET-TOKEN-98765';

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })),
    );

    const request = new Request('http://localhost:5173/api/git-proxy/github.com/org/repo.git/info/refs', {
      method: 'GET',
      headers: {
        authorization: secretBasic,
        'x-authorization': secretBearer,
      },
    });

    const response = await loader({
      request,
      params: { '*': 'github.com/org/repo.git/info/refs' },
      context: {} as LoaderFunctionArgs['context'],
    } as unknown as LoaderFunctionArgs);

    expect(response.status).toBe(200);

    const serializedLogs = logSpy.mock.calls.map((args) => JSON.stringify(args)).join('\n');
    expect(serializedLogs).not.toContain(secretBasic);
    expect(serializedLogs).not.toContain(secretBearer);
  });
});
