import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import Cookies from 'js-cookie';
import { expect, it } from 'vitest';
import { useSettings } from './useSettings';
import { getProviderSettingsFromCookie } from '~/lib/api/cookies';
import { providersStore } from '~/lib/stores/settings';

it('round-trips complete provider settings through the cookie used by server routes (220e2da)', () => {
  const initial = providersStore.get();
  const previousCookie = Cookies.get('providers');
  const { result, unmount } = renderHook(useSettings);
  const name = 'OpenAILike';

  try {
    fc.assert(
      fc.property(
        fc.integer({ min: 1024, max: 65_535 }),
        fc.boolean(),
        fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
        (port, enabled, alias) => {
          const baseUrl = `http://localhost:${port}`;
          const settings = { baseUrl, enabled, OPENAI_LIKE_API_MODELS: alias };

          act(() => result.current.updateProviderSettings(name, settings));
          act(() => result.current.updateProviderSettings(name, { enabled: !enabled }));

          expect(getProviderSettingsFromCookie(document.cookie)[name]).toMatchObject({
            ...settings,
            enabled: !enabled,
          });
        },
      ),
      { numRuns: 30 },
    );
  } finally {
    unmount();
    providersStore.set(initial);

    if (previousCookie === undefined) {
      Cookies.remove('providers');
    } else {
      Cookies.set('providers', previousCookie);
    }
  }
});
