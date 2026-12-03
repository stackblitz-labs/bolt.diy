import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { readChatBackup, writeChatBackup } from './chat-backup';
import { getAllChatRecords, openDatabase } from './db';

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
