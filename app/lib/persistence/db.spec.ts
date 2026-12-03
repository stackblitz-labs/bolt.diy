import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { createChatWithNextId, getMessagesById, getMessagesByUrlId, openDatabase, setMessages } from './db';
import { getMessageText } from './messageMigration';

it('allocates collision-free record IDs and URLs for concurrent imports (62fd5ad)', async () => {
  const slug = fc.stringMatching(/^[a-z][a-z0-9]{0,15}$/);

  await fc.assert(
    fc.asyncProperty(
      slug,
      fc.array(fc.string(), { minLength: 2, maxLength: 8 }),
      fc.nat(20),
      async (slug, texts, offset) => {
        vi.stubGlobal('indexedDB', new IDBFactory());

        const database = await openDatabase();

        try {
          expect(database).toBeDefined();

          const db = database!;
          await setMessages(db, String(offset + 1), [], slug);

          const newChats = await Promise.all(
            texts.map((text, index) =>
              createChatWithNextId(
                db,
                [{ id: `message-${index}`, role: 'user', parts: [{ type: 'text', text }] }],
                slug,
                undefined,
                undefined,
                true,
              ),
            ),
          );

          expect(new Set(newChats.map(({ id }) => id))).toEqual(
            new Set(texts.map((_, index) => String(offset + index + 2))),
          );
          expect(new Set(newChats.map(({ urlId }) => urlId))).toEqual(
            new Set(texts.map((_, index) => `${slug}-${index + 2}`)),
          );

          for (const [index, { id, urlId }] of newChats.entries()) {
            const byId = await getMessagesById(db, id);
            const byUrl = await getMessagesByUrlId(db, urlId!);
            expect(byUrl).toEqual(byId);
            expect(getMessageText(byId.messages[0])).toBe(texts[index]);
          }
        } finally {
          database?.close();
          vi.unstubAllGlobals();
        }
      },
    ),
    { numRuns: 30 },
  );
});

it('opens a newer compatible IndexedDB and keeps its saved history readable (ec53455)', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 3, max: 100 }), fc.string(), async (version, text) => {
      vi.stubGlobal('indexedDB', new IDBFactory());

      let database: IDBDatabase | undefined;

      try {
        database = await openDatabase();
        expect(database).toBeDefined();
        await setMessages(
          database!,
          '1',
          [{ id: 'message', role: 'user', parts: [{ type: 'text', text }] }],
          'project',
        );
        database!.close();

        const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('boltHistory', version);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        upgraded.close();

        database = await openDatabase();
        expect(database?.version).toBe(version);

        const reopened = await getMessagesByUrlId(database!, 'project');
        expect(getMessageText(reopened.messages[0])).toBe(text);
      } finally {
        database?.close();
        vi.unstubAllGlobals();
      }
    }),
    { numRuns: 25 },
  );
});
