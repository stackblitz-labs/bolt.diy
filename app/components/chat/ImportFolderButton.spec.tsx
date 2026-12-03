import { fireEvent, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { ImportFolderButton } from './ImportFolderButton';
import { getMessageText } from '~/lib/persistence/messageMigration';
import { MAX_FILES } from '~/utils/fileUtils';

vi.mock('~/utils/fileUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/fileUtils')>()),
  isBinaryFile: async () => false,
}));

function selectedFile(relativePath: string): File {
  const file = new File(['fixture'], relativePath.split('/').at(-1)!);
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });

  return file;
}

it('filters generated files relative to the imported root before applying the file limit (6e3b5dc)', async () => {
  await fc.assert(
    fc.asyncProperty(fc.constantFrom('dist', 'build', '.next', 'node_modules'), fc.nat(10), async (root, extra) => {
      const importChat = vi.fn(
        async (_description: string, _messages: Parameters<typeof getMessageText>[0][]) => undefined,
      );

      const { container, unmount } = render(<ImportFolderButton importChat={importChat} />);

      try {
        const files = Array.from({ length: MAX_FILES + extra }, (_, index) =>
          selectedFile(`${root}/node_modules/dependency-${index}.js`),
        );
        files.push(selectedFile(`${root}/src/main.js`));
        fireEvent.change(container.querySelector('input')!, { target: { files } });

        await waitFor(() => expect(importChat).toHaveBeenCalledOnce());

        const [description, messages] = importChat.mock.calls[0];
        expect(description).toBe(root);
        expect(Array.from(getMessageText(messages[1]).matchAll(/filePath="([^"]+)"/g), ([, path]) => path)).toEqual([
          'src/main.js',
        ]);
      } finally {
        unmount();
      }
    }),
    { numRuns: 12 },
  );
});
