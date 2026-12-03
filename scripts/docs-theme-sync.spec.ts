import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';

const script = new Script(readFileSync(new URL('../docs/docs/javascripts/theme-sync.js', import.meta.url), 'utf8'));
const theme = fc.constantFrom('light', 'dark');
const unknownTheme = fc.string().filter((value) => value !== 'light' && value !== 'dark');
const setting = fc.oneof(theme, unknownTheme, fc.constant(null));

it('applies and persists a valid URL theme and otherwise restores a saved theme (4d357d8, a77dc71)', () => {
  fc.assert(
    fc.property(setting, setting, (requested, saved) => {
      const search = requested === null ? '' : `?theme=${encodeURIComponent(requested)}`;
      const localStorage = { getItem: vi.fn(() => saved), setItem: vi.fn() };
      const setAttribute = vi.fn();

      script.runInNewContext({
        window: { location: { search } },
        document: { body: { setAttribute } },
        localStorage,
        URLSearchParams,
      });

      const explicit = requested === 'light' || requested === 'dark';
      const expected = explicit ? requested : saved;

      if (expected === 'light' || expected === 'dark') {
        expect(setAttribute).toHaveBeenCalledExactlyOnceWith(
          'data-md-color-scheme',
          expected === 'dark' ? 'slate' : 'default',
        );
      } else {
        expect(setAttribute).not.toHaveBeenCalled();
      }

      expect(localStorage.setItem.mock.calls).toEqual(explicit ? [['bolt-theme', requested]] : []);
    }),
  );
});
