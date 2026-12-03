import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import { BaseProvider } from './base-provider';
import { setEnv } from './env';

class FixtureProvider extends BaseProvider {
  getModelInstance(): never {
    throw new Error('The fixture only resolves provider settings');
  }
}

afterEach(() => {
  setEnv({});
  vi.unstubAllEnvs();
});

it('looks up the API key under its own env variable and honors settings precedence (6aaff63)', () => {
  const provider = new FixtureProvider({ name: 'Fixture', config: {}, staticModels: [] });
  const key = 'FIXTURE_API_KEY';
  const urlKey = 'FIXTURE_API_URL';
  const credential = fc.stringMatching(/^[a-zA-Z0-9]{1,32}$/);
  const keys = fc.tuple(credential, credential, credential, credential);

  fc.assert(
    fc.property(keys, fc.nat(3), ([user, server, process, fallback], tier) => {
      const baseUrl = 'https://provider.example';
      setEnv({ [urlKey]: baseUrl + '/', [key]: `fallback-${fallback}` });
      vi.stubEnv(key, tier <= 2 ? `process-${process}` : undefined);

      const resolved = provider.getProviderBaseUrlAndKey({
        apiKeys: tier === 0 ? { Fixture: `user-${user}` } : {},
        serverEnv: tier <= 1 ? { [key]: `server-${server}` } : {},
        defaultBaseUrlKey: urlKey,
        defaultApiTokenKey: key,
      });

      expect(resolved).toEqual({
        baseUrl,
        apiKey: [`user-${user}`, `server-${server}`, `process-${process}`, `fallback-${fallback}`][tier],
      });
    }),
  );
});
