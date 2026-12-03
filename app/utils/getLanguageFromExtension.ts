export const getLanguageFromExtension = (ext: string): string => {
  const map: Record<string, string> = {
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

  const extension = ext.toLowerCase();

  return Object.hasOwn(map, extension) ? map[extension] : 'typescript';
};

export function getLanguageFromFilename(filePath: string): string {
  const filename = filePath.split(/[/\\]/).pop() ?? '';
  const dot = filename.lastIndexOf('.');

  return getLanguageFromExtension(dot > 0 ? filename.slice(dot + 1) : '');
}
