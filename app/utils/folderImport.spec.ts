import fc from 'fast-check';
import { expect, it } from 'vitest';
import { createChatFromFolder } from './folderImport';
import { getMessageText } from '~/lib/persistence/messageMigration';

const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,16}$/);

it('alternates chat roles and retains imported paths with or without setup commands (f5fbf42)', async () => {
  await fc.assert(
    fc.asyncProperty(name, fc.constantFrom('plain', 'static', 'node'), async (folder, kind) => {
      const entries = [
        ['src/notes.txt', 'example'],
        ...(kind === 'static' ? [['index.html', '<h1>Example</h1>']] : []),
        ...(kind === 'node' ? [['package.json', '{"scripts":{"dev":"vite"}}']] : []),
      ];
      const files = entries.map(([path, content]) => {
        const file = new File([content], path.split('/').at(-1)!);
        Object.defineProperty(file, 'webkitRelativePath', { value: `${folder}/${path}` });

        return file;
      });

      const messages = await createChatFromFolder(files, [], folder);

      expect(messages.map(({ role }) => role)).toEqual(
        kind === 'plain' ? ['user', 'assistant'] : ['user', 'assistant', 'user', 'assistant'],
      );
      expect(getMessageText(messages[0])).toContain(folder);
      expect(Array.from(getMessageText(messages[1]).matchAll(/filePath="([^"]+)"/g), ([, path]) => path)).toEqual(
        entries.map(([path]) => path),
      );

      if (kind === 'node') {
        expect(getMessageText(messages[3])).toContain('npm run dev');
      } else if (kind === 'static') {
        expect(getMessageText(messages[3])).toContain('npx --yes serve');
      }
    }),
    { numRuns: 30 },
  );
});
