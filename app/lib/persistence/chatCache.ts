import { getMessages, getSnapshot } from './db';
import type { Snapshot } from './types';

type ChatHistoryItem = Awaited<ReturnType<typeof getMessages>>;

const messageCache = new Map<string, WeakMap<IDBDatabase, Promise<ChatHistoryItem>>>();
const snapshotCache = new Map<string, WeakMap<IDBDatabase, Promise<Snapshot | undefined>>>();

/**
 * Prefetch chat messages and snapshot from IndexedDB on hover.
 * This primes the in-memory cache before the user clicks to switch chats.
 */
export function prefetchChat(database: IDBDatabase | undefined, id: string, recordId?: string) {
  if (!database || !id) {
    return;
  }

  const messages = getCachedMessages(database, id);

  if (recordId) {
    void getCachedSnapshot(database, recordId).catch(() => undefined);
    void messages.catch(() => undefined);

    return;
  }

  void messages
    .then((chat) => {
      return chat && getCachedSnapshot(database, chat.id);
    })
    .catch(() => undefined);
}

/**
 * Get messages, using the cached promise if available from prefetch.
 */
export async function getCachedMessages(database: IDBDatabase, id: string): Promise<ChatHistoryItem> {
  return readCached(messageCache, database, id, getMessages);
}

/**
 * Get snapshot, using the cached promise if available from prefetch.
 */
export async function getCachedSnapshot(database: IDBDatabase, id: string): Promise<Snapshot | undefined> {
  return readCached(snapshotCache, database, id, getSnapshot);
}

function readCached<T>(
  cache: Map<string, WeakMap<IDBDatabase, Promise<T>>>,
  database: IDBDatabase,
  id: string,
  read: (database: IDBDatabase, id: string) => Promise<T>,
): Promise<T> {
  let byDatabase = cache.get(id);

  if (!byDatabase) {
    byDatabase = new WeakMap();
    cache.set(id, byDatabase);
  }

  const cached = byDatabase.get(database);

  if (cached) {
    return cached;
  }

  const promise = read(database, id);
  const entries = byDatabase;
  entries.set(database, promise);
  void promise.catch(() => entries.delete(database));

  return promise;
}

/**
 * Invalidate cache entry when chat or snapshot is saved/updated.
 */
export function invalidateChatCache(id?: string) {
  if (id) {
    messageCache.delete(id);
    snapshotCache.delete(id);
  } else {
    messageCache.clear();
    snapshotCache.clear();
  }
}
