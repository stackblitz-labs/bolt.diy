import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedMessages, getCachedSnapshot, invalidateChatCache, prefetchChat } from './chatCache';
import * as dbModule from './db';

vi.mock('./db', () => ({
  getMessages: vi.fn(),
  getSnapshot: vi.fn(),
}));

describe('chatCache', () => {
  const fakeDb = {} as IDBDatabase;

  beforeEach(() => {
    invalidateChatCache();
    vi.clearAllMocks();
  });

  it('coalesces URL-based prefetches and keys each snapshot by its persisted chat ID (f95520d)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.string(), fc.boolean(), async (slug, id, knownRecordId) => {
        invalidateChatCache();
        vi.clearAllMocks();

        const urlId = `public-${slug}`;
        const recordId = `record-${id}`;
        const chat = { id: recordId, urlId, messages: [], timestamp: 'now' };
        const snapshot = { chatIndex: 'm1', files: {} };
        vi.mocked(dbModule.getMessages).mockResolvedValue(chat);
        vi.mocked(dbModule.getSnapshot).mockResolvedValue(snapshot);

        prefetchChat(fakeDb, urlId, knownRecordId ? recordId : undefined);
        prefetchChat(fakeDb, urlId, knownRecordId ? recordId : undefined);

        expect(await getCachedMessages(fakeDb, urlId)).toEqual(chat);
        expect(await getCachedSnapshot(fakeDb, recordId)).toEqual(snapshot);
        expect(vi.mocked(dbModule.getMessages).mock.calls).toEqual([[fakeDb, urlId]]);
        expect(vi.mocked(dbModule.getSnapshot).mock.calls).toEqual([[fakeDb, recordId]]);
      }),
    );
  });

  it('prefetches messages and snapshot into cache', async () => {
    const fakeChat = { id: 'c1', urlId: 'public-c1', messages: [], timestamp: 'now' } as any;
    const fakeSnapshot = { chatIndex: 'm1', files: {} } as any;

    vi.mocked(dbModule.getMessages).mockResolvedValue(fakeChat);
    vi.mocked(dbModule.getSnapshot).mockResolvedValue(fakeSnapshot);

    prefetchChat(fakeDb, 'public-c1');

    expect(dbModule.getMessages).toHaveBeenCalledTimes(1);

    // Subsequent getCached calls should use the cached promise without extra DB queries
    const messages = await getCachedMessages(fakeDb, 'public-c1');
    const snapshot = await getCachedSnapshot(fakeDb, 'c1');

    expect(messages).toEqual(fakeChat);
    expect(snapshot).toEqual(fakeSnapshot);
    expect(dbModule.getMessages).toHaveBeenCalledTimes(1);
    expect(dbModule.getSnapshot).toHaveBeenCalledTimes(1);
    expect(dbModule.getSnapshot).toHaveBeenCalledWith(fakeDb, 'c1');
  });

  it('invalidates cache by id', async () => {
    const fakeChat1 = { id: 'c1', messages: [], timestamp: 'now' } as any;
    const fakeChat2 = { id: 'c2', messages: [], timestamp: 'now' } as any;

    vi.mocked(dbModule.getMessages).mockResolvedValueOnce(fakeChat1).mockResolvedValueOnce(fakeChat2);

    await getCachedMessages(fakeDb, 'c1');
    expect(dbModule.getMessages).toHaveBeenCalledTimes(1);

    invalidateChatCache('c1');

    await getCachedMessages(fakeDb, 'c1');
    expect(dbModule.getMessages).toHaveBeenCalledTimes(2);
  });

  it('isolates messages and snapshots per database and invalidates both connections by ID', async () => {
    const otherDb = {} as IDBDatabase;
    const first = { id: 'c1', description: 'first', messages: [], timestamp: 'now' };
    const second = { ...first, description: 'second' };
    const firstSnapshot = { chatIndex: 'first', files: {} };
    const secondSnapshot = { chatIndex: 'second', files: {} };

    vi.mocked(dbModule.getMessages).mockImplementation(async (db) => (db === fakeDb ? first : second));
    vi.mocked(dbModule.getSnapshot).mockImplementation(async (db) => (db === fakeDb ? firstSnapshot : secondSnapshot));

    expect(await getCachedMessages(fakeDb, 'c1')).toBe(first);
    expect(await getCachedMessages(otherDb, 'c1')).toBe(second);
    expect(await getCachedSnapshot(fakeDb, 'c1')).toBe(firstSnapshot);
    expect(await getCachedSnapshot(otherDb, 'c1')).toBe(secondSnapshot);
    invalidateChatCache('c1');
    await Promise.all([getCachedMessages(fakeDb, 'c1'), getCachedMessages(otherDb, 'c1')]);
    await Promise.all([getCachedSnapshot(fakeDb, 'c1'), getCachedSnapshot(otherDb, 'c1')]);
    expect(dbModule.getMessages).toHaveBeenCalledTimes(4);
    expect(dbModule.getSnapshot).toHaveBeenCalledTimes(4);
  });

  it('keeps identical chat IDs isolated across any set of database connections (6138a43)', async () => {
    const records = fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,10}$/), { minLength: 2, maxLength: 8 });

    await fc.assert(
      fc.asyncProperty(records, async (recordIds) => {
        invalidateChatCache();
        vi.clearAllMocks();

        const databases = recordIds.map(() => ({}) as IDBDatabase);

        const messages = new Map(
          databases.map((db, index) => [
            db,
            { id: 'shared-id', messages: [], description: recordIds[index], timestamp: 'now' },
          ]),
        );

        const snapshots = new Map(databases.map((db, index) => [db, { chatIndex: recordIds[index], files: {} }]));
        vi.mocked(dbModule.getMessages).mockImplementation(async (db) => messages.get(db)!);
        vi.mocked(dbModule.getSnapshot).mockImplementation(async (db) => snapshots.get(db)!);

        for (const [index, db] of databases.entries()) {
          await expect(getCachedMessages(db, 'shared-id')).resolves.toBe(messages.get(db));
          await expect(getCachedSnapshot(db, 'shared-id')).resolves.toBe(snapshots.get(db));
          expect((await getCachedMessages(db, 'shared-id')).description).toBe(recordIds[index]);
        }

        expect(dbModule.getMessages).toHaveBeenCalledTimes(databases.length);
        expect(dbModule.getSnapshot).toHaveBeenCalledTimes(databases.length);
      }),
    );
  });

  it('does nothing when prefetching with undefined database or id', () => {
    prefetchChat(undefined, 'c1');
    prefetchChat(fakeDb, '');

    expect(dbModule.getMessages).not.toHaveBeenCalled();
    expect(dbModule.getSnapshot).not.toHaveBeenCalled();
  });
});
