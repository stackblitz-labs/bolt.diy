import type { FileMap } from '~/lib/stores/files';

export interface Snapshot {
  chatIndex: string;
  files: FileMap;
  summary?: string;
  preserveMessagesOnRestore?: boolean;
}

export interface SnapshotRecord {
  chatId: string | [chatId: string, messageId: string];
  snapshot: Snapshot;
}
