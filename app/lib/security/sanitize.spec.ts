import fc from 'fast-check';
import { expect, it } from 'vitest';
import { sanitizeCodeHtml, sanitizeHtml } from './sanitize';

it('preserves formatted text while excluding markup outside each renderer’s allowlist (04937af)', () => {
  const token = fc.stringMatching(/^[a-zA-Z0-9]{1,24}$/);

  fc.assert(
    fc.property(token, token, (text, className) => {
      const allowed = `<span class="${className}">${text}</span>`;
      const dirty = `<span class="${className}" data-extra="unused">${text}</span><input value="unused"><strong>bold</strong>`;

      expect(sanitizeHtml(dirty)).toBe(`${allowed}<strong>bold</strong>`);
      expect(sanitizeCodeHtml(dirty)).toBe(`${allowed}bold`);
      expect(sanitizeHtml(sanitizeHtml(dirty))).toBe(sanitizeHtml(dirty));
      expect(sanitizeCodeHtml(sanitizeCodeHtml(dirty))).toBe(sanitizeCodeHtml(dirty));
    }),
  );
});
