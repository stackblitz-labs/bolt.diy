import { fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { FileTree } from './FileTree';
import type { FileMap } from '~/lib/stores/files';

vi.mock('~/lib/stores/workbench', () => ({
  workbenchStore: {
    files: { get: () => ({}) },
    isFolderLocked: () => ({ isLocked: false }),
    isFileLocked: () => ({ locked: false }),
  },
}));

const rootFolder = '/home/project';
const file = { type: 'file', content: '', isBinary: false } as const;
const label = fc.stringMatching(/^[a-z][a-z0-9]{0,16}$/);

it('renders folders before files and keeps every subtree contiguous regardless of insertion order (fb2d957)', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.integer({ min: 1, max: 999 }), { minLength: 2, maxLength: 6 }),
      fc.uniqueArray(fc.integer({ min: 1, max: 999 }), { minLength: 2, maxLength: 6 }),
      (folders, topLevelFiles) => {
        const files: FileMap = Object.fromEntries([
          ...topLevelFiles.map((n) => [`${rootFolder}/file${n}.txt`, file] as const),
          ...folders.map((n) => [`${rootFolder}/folder${n}/child${n}.txt`, file] as const),
        ]);

        const onFileSelect = vi.fn();

        const { container, unmount } = render(
          <FileTree files={files} rootFolder={rootFolder} hideRoot onFileSelect={onFileSelect} />,
        );

        try {
          const expected = [
            ...folders.toSorted((a, b) => a - b).flatMap((n) => [`folder${n}`, `child${n}.txt`]),
            ...topLevelFiles.toSorted((a, b) => a - b).map((n) => `file${n}.txt`),
          ];

          const buttons = Array.from(container.querySelectorAll('button'));

          expect(buttons.map((button) => button.textContent)).toEqual(expected);
          fireEvent.click(buttons[1]);

          const firstFolder = Math.min(...folders);
          expect(onFileSelect).toHaveBeenCalledExactlyOnceWith(
            `${rootFolder}/folder${firstFolder}/child${firstFolder}.txt`,
          );
        } finally {
          unmount();
        }
      },
    ),
    { numRuns: 30 },
  );
});

it('hides generated directories without hiding project filenames that contain their names (6c39477)', () => {
  fc.assert(
    fc.property(label, fc.constantFrom('.next', '.astro'), (name, generatedDirectory) => {
      const visible = `${name}${generatedDirectory}.txt`;

      const files: FileMap = {
        [`${rootFolder}/${generatedDirectory}/output.js`]: file,
        [`${rootFolder}/node_modules/${name}/index.js`]: file,
        [`${rootFolder}/${visible}`]: file,
      };

      const { container, unmount } = render(<FileTree files={files} rootFolder={rootFolder} hideRoot />);

      try {
        expect(Array.from(container.querySelectorAll('button'), (button) => button.textContent)).toEqual([visible]);
      } finally {
        unmount();
      }
    }),
    { numRuns: 30 },
  );
});
