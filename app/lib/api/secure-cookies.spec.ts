import fc from 'fast-check';
import Cookies from 'js-cookie';
import { expect, it, vi } from 'vitest';
import { removeSecureCookie, setSecureCookie } from './secure-cookies';

vi.mock('js-cookie', () => ({ default: { set: vi.fn(), remove: vi.fn() } }));

it('applies the same strict cookie protections when setting and removing values (e2dfc62)', () => {
  const segment = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);

  fc.assert(
    fc.property(
      segment,
      fc.string(),
      fc.option(segment, { nil: undefined }),
      fc.boolean(),
      (name, value, segment, https) => {
        vi.clearAllMocks();
        vi.stubGlobal('window', { location: { protocol: https ? 'https:' : 'http:' } });

        const path = segment === undefined ? undefined : `/${segment}`;
        const requested = { path, sameSite: 'lax' as const, secure: !https, expires: 7 };
        const expected = { path: path ?? '/', sameSite: 'strict', secure: https, expires: 7 };

        try {
          setSecureCookie(name, value, requested);
          removeSecureCookie(name, requested);
          expect(Cookies.set).toHaveBeenCalledExactlyOnceWith(name, value, expected);
          expect(Cookies.remove).toHaveBeenCalledExactlyOnceWith(name, expected);
        } finally {
          vi.unstubAllGlobals();
        }
      },
    ),
  );
});
