import type { WebContainer } from '@webcontainer/api';

// Keep this conservative once a process or write has had access to a workdir.
const usedWorkspaces: WeakSet<WebContainer> = import.meta.hot?.data?.usedWorkspaces ?? new WeakSet();

if (import.meta.hot?.data) {
  import.meta.hot.data.usedWorkspaces = usedWorkspaces;
}

export function markWorkspaceUsed(container: WebContainer) {
  usedWorkspaces.add(container);
}

export function hasUsedWorkspace(container: WebContainer) {
  return usedWorkspaces.has(container);
}
