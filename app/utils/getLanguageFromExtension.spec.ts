import fc from 'fast-check';
import { expect, it } from 'vitest';
import { getLanguageFromExtension, getLanguageFromFilename } from './getLanguageFromExtension';

it('selects a diff highlighter for each historically added language (b018742, 964e197)', () => {
  const languages = {
    php: 'php',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    cs: 'csharp',
    go: 'go',
    rb: 'ruby',
    rs: 'rust',
  };

  for (const [extension, language] of Object.entries(languages)) {
    expect(getLanguageFromExtension(extension)).toBe(language);
  }
});

it('keeps unknown file extensions on the default highlighter', () => {
  const unknown = fc.stringMatching(/^unknown-[a-z0-9]{1,20}$/);

  fc.assert(
    fc.property(unknown, (extension) => {
      expect(getLanguageFromExtension(extension)).toBe('typescript');
    }),
    { examples: [[''], ['constructor'], ['toString'], ['__proto__']] },
  );
});

it.each([
  ['src/main.JS', 'javascript'],
  ['src.version/py', 'typescript'],
  ['src\\main.PY', 'python'],
  ['.py', 'typescript'],
])('uses the extension of the final filename in %s', (path, language) => {
  expect(getLanguageFromFilename(path)).toBe(language);
});
