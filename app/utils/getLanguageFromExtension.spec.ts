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

it('detects the final file extension across nested paths and casing (1c782ce)', () => {
  const supported = {
    js: 'javascript',
    jsx: 'jsx',
    ts: 'typescript',
    tsx: 'tsx',
    json: 'json',
    html: 'html',
    css: 'css',
    py: 'python',
    java: 'java',
    rb: 'ruby',
    cpp: 'cpp',
    c: 'c',
    cs: 'csharp',
    go: 'go',
    rs: 'rust',
    php: 'php',
    swift: 'swift',
    md: 'plaintext',
    sh: 'bash',
  };

  const folder = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/);
  const filename = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/);
  const language = fc.constantFrom(...Object.entries(supported));

  fc.assert(
    fc.property(folder, filename, language, fc.boolean(), (folder, filename, [extension, expected], windowsPath) => {
      const separator = windowsPath ? '\\' : '/';
      const path = [folder, 'version.with.dots', `${filename}.source.${extension.toUpperCase()}`].join(separator);

      expect(getLanguageFromFilename(path)).toBe(expected);
    }),
  );
});
