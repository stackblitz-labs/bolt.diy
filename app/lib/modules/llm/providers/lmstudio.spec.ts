import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import LMStudioProvider from './lmstudio';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('discovers LM Studio models through the local default and Docker host mapping (4c81cb0, 49c7129)', async () => {
  vi.stubEnv('LMSTUDIO_API_BASE_URL', undefined);
  vi.stubEnv('RUNNING_IN_DOCKER', undefined);

  const model = fc.stringMatching(/^[a-z][a-z0-9-]{0,32}$/);
  const port = fc.option(fc.integer({ min: 1024, max: 65_535 }), { nil: undefined });

  await fc.assert(
    fc.asyncProperty(model, port, fc.boolean(), async (id, port, docker) => {
      const fetchMock = vi.fn(async () => Response.json({ data: [{ id }] }));
      vi.stubGlobal('fetch', fetchMock);

      const env: Record<string, string> = docker ? { RUNNING_IN_DOCKER: 'true' } : {};
      const settings = port === undefined ? undefined : { baseUrl: `http://localhost:${port}/` };
      const host = docker ? 'host.docker.internal' : 'localhost';
      const models = await new LMStudioProvider().getDynamicModels({}, settings, env);

      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`http://${host}:${port ?? 1234}/v1/models`, {
        signal: expect.any(AbortSignal),
      });
      expect(models).toEqual([expect.objectContaining({ name: id, provider: 'LMStudio' })]);
    }),
    {
      examples: [
        ['default', undefined, false],
        ['docker', undefined, true],
      ],
    },
  );
});
