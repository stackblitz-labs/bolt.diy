import { buildSnapshotTree } from './chat-snapshot';
import type { Snapshot } from './types';
import { workbenchStore } from '~/lib/stores/workbench';
import { webcontainer } from '~/lib/webcontainer';
import { markWorkspaceUsed } from '~/lib/webcontainer/workspace-usage';

// All history consumers share the same workspace, including during route changes.
let filesystemTransitionQueue: Promise<void> = Promise.resolve();

export function serializeFilesystemTransition<T>(operation: () => Promise<T>): Promise<T> {
  const transition = filesystemTransitionQueue.then(operation, operation);
  filesystemTransitionQueue = transition.then(
    () => undefined,
    () => undefined,
  );

  return transition;
}

export async function restoreSnapshotFiles(snapshot: Snapshot, isCurrentLoad: () => boolean) {
  const entries = Object.entries(snapshot.files ?? {});

  if (!entries.some(([, entry]) => entry)) {
    return;
  }

  await serializeFilesystemTransition(async () => {
    if (!isCurrentLoad()) {
      return;
    }

    const container = await webcontainer;

    if (!isCurrentLoad()) {
      return;
    }

    const { tree, restoredFiles } = buildSnapshotTree(entries, container.workdir);

    // A single mount avoids one filesystem round trip per entry.
    markWorkspaceUsed(container);
    await container.mount(tree);

    if (isCurrentLoad()) {
      workbenchStore.files.set({ ...workbenchStore.files.get(), ...restoredFiles });
    }
  });
}
