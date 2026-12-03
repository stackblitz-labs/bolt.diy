import type { PathWatcherEvent, WebContainer } from '@webcontainer/api';
import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import { FilesStore } from './files';
import { markWorkspaceUsed } from '~/lib/webcontainer/workspace-usage';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('saves any text into an existing empty file and can clear and refill it (8deee04)', async () => {
  vi.stubGlobal('self', globalThis);

  await fc.assert(
    fc.asyncProperty(fc.string(), fc.string(), async (firstContent, nextContent) => {
      const workdir = '/home/project';
      const filePath = `${workdir}/notes.txt`;
      const writeFile = vi.fn(async () => undefined);
      const container = { workdir, fs: { writeFile }, internal: { watchPaths: vi.fn() } } as unknown as WebContainer;
      const store = new FilesStore(Promise.resolve(container));
      store.files.set({ [filePath]: { type: 'file', content: '', isBinary: false } });

      for (const content of [firstContent, '', nextContent]) {
        await store.saveFile(filePath, content);

        expect(store.getFile(filePath)?.content).toBe(content);
      }

      expect(writeFile.mock.calls).toEqual([
        ['notes.txt', firstContent],
        ['notes.txt', ''],
        ['notes.txt', nextContent],
      ]);
    }),
  );
});

it('remembers recursive deletions when reconstructing the file store (f02e10c)', async () => {
  const label = fc.stringMatching(/^[a-z][a-z0-9]{0,20}$/);
  vi.stubGlobal('self', globalThis);

  await fc.assert(
    fc.asyncProperty(label, fc.uniqueArray(label, { minLength: 1, maxLength: 6 }), async (name, files) => {
      const saved = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
        removeItem: (key: string) => saved.delete(key),
      });

      const workdir = '/home/project';
      const removed = `${workdir}/${name}`;
      const sibling = `${workdir}/${name}-other.txt`;
      const file = { type: 'file', content: 'fixture', isBinary: false } as const;

      const original = {
        [removed]: { type: 'folder' as const },
        ...Object.fromEntries(files.map((fileName) => [`${removed}/nested/${fileName}.txt`, file])),
        [sibling]: file,
      };

      const rm = vi.fn(async () => undefined);
      const container = { workdir, fs: { rm }, internal: { watchPaths: vi.fn() } } as unknown as WebContainer;
      const store = new FilesStore(Promise.resolve(container));
      store.files.set(original);

      await store.deleteFolder(removed);
      expect(rm).toHaveBeenCalledExactlyOnceWith(name, { recursive: true });

      const restored = new FilesStore(Promise.resolve(container));
      restored.files.set(original);
      await Promise.resolve();

      expect(restored.filesCount).toBe(1);
      expect(restored.getFile(sibling)).toEqual(file);
      expect(restored.getFileOrFolder(removed)).toBeUndefined();
      expect(files.map((fileName) => restored.getFile(`${removed}/nested/${fileName}.txt`))).toEqual(
        files.map(() => undefined),
      );
    }),
    { numRuns: 25 },
  );
});

it('clears the file store without waiting for a fresh WebContainer to boot', async () => {
  const store = new FilesStore(new Promise<WebContainer>(() => undefined));
  store.files.set({ '/home/project/index.html': { type: 'file', content: '<main />', isBinary: false } });

  await store.reset({ clearContainer: false });

  expect(store.filesCount).toBe(0);
});

it('skips filesystem requests for unused workspaces and clears them after they have been used', async () => {
  vi.stubGlobal('self', globalThis);

  const fs = { readdir: vi.fn(async () => ['generated.txt']), rm: vi.fn(async () => undefined) };
  const container = { fs, internal: { watchPaths: vi.fn() } } as unknown as WebContainer;
  const store = new FilesStore(Promise.resolve(container));

  await store.reset({ skipUnusedWorkspace: true });
  expect(fs.readdir).not.toHaveBeenCalled();

  markWorkspaceUsed(container);
  await store.reset({ skipUnusedWorkspace: true });
  expect(fs.rm).toHaveBeenCalledWith('generated.txt', { recursive: true });
});

it('publishes a watcher burst once and ignores unchanged file events', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('self', globalThis);

  let emit!: (events: PathWatcherEvent[]) => void;

  const watchPaths = vi.fn((_options, listener: typeof emit) => {
    emit = listener;
  });

  const container = { internal: { watchPaths } } as unknown as WebContainer;
  const store = new FilesStore(Promise.resolve(container));
  await Promise.resolve();

  const onChange = vi.fn();
  const unsubscribe = store.files.listen(onChange);
  const folder = '/home/project/src';
  const nestedFile = folder + '/index.ts';
  const sibling = '/home/project/src-utils.ts';
  const buffer = new TextEncoder().encode('export {};');

  const event = (type: PathWatcherEvent['type'], path: string, content?: Uint8Array): PathWatcherEvent => ({
    type,
    path,
    buffer: content,
    mtime: 0,
    ino: 0,
  });

  emit([event('add_dir', folder + '/'), event('add_file', nestedFile, buffer)]);
  emit([event('add_file', sibling, buffer)]);
  await vi.advanceTimersByTimeAsync(100);

  expect(onChange).toHaveBeenCalledTimes(1);
  expect(store.filesCount).toBe(2);

  const originalSibling = store.getFile(sibling);

  emit([event('change', nestedFile, buffer), event('add_dir', folder)]);
  await vi.advanceTimersByTimeAsync(100);
  expect(onChange).toHaveBeenCalledTimes(1);

  emit([event('remove_dir', folder), event('remove_file', nestedFile)]);
  await vi.advanceTimersByTimeAsync(100);
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(store.getFileOrFolder(folder)).toBeUndefined();
  expect(store.getFile(nestedFile)).toBeUndefined();
  expect(store.getFile(sibling)).toBe(originalSibling);
  expect(store.filesCount).toBe(1);

  unsubscribe();
});
