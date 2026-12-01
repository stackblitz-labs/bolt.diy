import type { PathWatcherEvent, WebContainer } from '@webcontainer/api';
import { afterEach, expect, it, vi } from 'vitest';
import { FilesStore } from './files';
import { markWorkspaceUsed } from '~/lib/webcontainer/workspace-usage';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
