import { generateId } from 'ai';
import type { SnapshotRecord } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function readChatBackup(data: unknown) {
  if (!isRecord(data) || !Array.isArray(data.chats)) {
    throw new Error('Invalid chat data format: missing or invalid chats array');
  }

  return data.chats.map((chat: unknown) => {
    if (!isRecord(chat) || !chat.id || !Array.isArray(chat.messages)) {
      throw new Error('Invalid chat format: missing required fields');
    }

    const messages = chat.messages.map((message: unknown) => {
      if (!isRecord(message) || !message.role) {
        throw new Error('Invalid message format: missing required fields');
      }

      // Older backups carry content, while current backups carry parts.
      if (!message.content && !(Array.isArray(message.parts) && message.parts.length > 0)) {
        throw new Error('Invalid message format: missing required fields');
      }

      return { ...message, id: message.id || generateId(), timestamp: message.timestamp || Date.now() };
    });

    return {
      id: chat.id,
      description: chat.description || '',
      messages,
      timestamp: chat.timestamp || new Date().toISOString(),
      urlId: chat.urlId || null,
      metadata: chat.metadata || null,
    };
  });
}

export async function writeChatBackup(
  db: IDBDatabase,
  chats: readonly unknown[],
  {
    replace = false,
    onProgress,
    snapshots,
  }: { replace?: boolean; onProgress?: (processed: number) => void; snapshots?: SnapshotRecord[] } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(snapshots?.length ? ['chats', 'snapshots'] : 'chats', 'readwrite');
    const store = transaction.objectStore('chats');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Chat backup write was aborted'));

    try {
      if (replace) {
        store.clear();
      }

      for (const [index, chat] of chats.entries()) {
        store.put(chat);
        onProgress?.(index + 1);
      }

      if (snapshots?.length) {
        const snapshotStore = transaction.objectStore('snapshots');

        for (const snapshot of snapshots) {
          snapshotStore.put(snapshot);
        }
      }
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export function clearLegacyChatHistory(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('bolt_chat_history');
    }
  } catch (error) {
    // The IndexedDB change has already committed.
    console.warn('Could not clear legacy chat history:', error);
  }
}
