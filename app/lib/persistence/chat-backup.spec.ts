import type { UIMessage } from 'ai';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { readChatBackup, writeChatBackup } from './chat-backup';
import { deleteAllChats } from './chats';
import { getAllChatRecords, getArchivedSnapshot, getSnapshot, openDatabase, setSnapshot } from './db';

it('validates both backup formats and carries older and unknown message fields through', () => {
  const legacy = { id: 'legacy', role: 'user', content: 'old', annotations: ['original'] };
  const modern = { id: 'modern', role: 'assistant', parts: [{ type: 'text', text: 'new' }], futureField: { a: 1 } };
  const [chat] = readChatBackup({ chats: [{ id: 'chat', messages: [legacy, modern] }] });

  expect(chat.messages).toEqual([
    { ...legacy, timestamp: expect.any(Number) },
    { ...modern, timestamp: expect.any(Number) },
  ]);
  expect(() => readChatBackup({ chats: [{ id: 'chat', messages: [{ role: 'user' }] }] })).toThrow(
    'Invalid message format',
  );
});

it('rolls back the entire replacement if any backup record violates an index constraint', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());

  const db = (await openDatabase())!;
  const original = { id: 'original', messages: [], urlId: 'previous', extraField: 'retained' };

  try {
    await writeChatBackup(db, [original]);
    await expect(
      writeChatBackup(
        db,
        [
          { id: '1', urlId: 'duplicate' },
          { id: '2', urlId: 'duplicate' },
        ],
        { replace: true },
      ),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await getAllChatRecords(db)).toEqual([original]);

    const restored = { ...original, id: 'restored' };
    await writeChatBackup(db, [restored], { replace: true });
    expect(await getAllChatRecords(db)).toEqual([restored]);
  } finally {
    db.close();
    vi.unstubAllGlobals();
  }
});

it('deletes both kinds of checkpoint and restores them only when undo includes the snapshots', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);

  const db = (await openDatabase())!;

  const messages: UIMessage[] = [
    { id: 'first', role: 'assistant', parts: [] },
    { id: 'last', role: 'assistant', parts: [] },
  ];

  const chat = { id: 'chat', messages };
  const first = { chatIndex: 'first', files: {} };
  const last = { chatIndex: 'last', files: {} };

  try {
    await writeChatBackup(db, [chat]);
    await setSnapshot(db, chat.id, first);
    await setSnapshot(db, chat.id, last);

    const previous = await deleteAllChats(db);
    expect(await getAllChatRecords(db)).toEqual([]);

    await writeChatBackup(db, [chat]);
    expect(await getSnapshot(db, chat.id)).toBeUndefined();
    expect(await getArchivedSnapshot(db, chat.id, messages)).toBeUndefined();

    await writeChatBackup(db, previous.chats, { snapshots: previous.snapshots });
    expect(await getSnapshot(db, chat.id)).toEqual(last);
    expect(await getArchivedSnapshot(db, chat.id, messages)).toEqual(first);
  } finally {
    db.close();
    vi.unstubAllGlobals();
  }
});
