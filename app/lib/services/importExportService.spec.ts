import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ImportExportService } from './importExportService';

/**
 * Minimal IDBDatabase stub. getAllChats only touches db.name, db.version,
 * db.transaction(['chats'], 'readonly') -> objectStore('chats').getAll().
 */
function stubDb(rows: unknown[]): IDBDatabase {
  const request: Record<string, unknown> = {};

  const store = {
    getAll: () => {
      queueMicrotask(() => {
        request.result = rows;
        (request.onsuccess as (() => void) | undefined)?.();
      });
      return request;
    },
  };

  const transaction = { objectStore: () => store };

  return {
    name: 'stub',
    version: 2,
    transaction: () => transaction,
  } as unknown as IDBDatabase;
}

describe('ImportExportService.exportAllChats', () => {
  it('preserves message order and arbitrary JSON fields across every exported chat (1bf219d)', async () => {
    const message = fc.record({
      role: fc.constantFrom('user', 'assistant'),
      content: fc.string(),
      futureFields: fc.dictionary(fc.string(), fc.jsonValue()),
    });

    const histories = fc.array(fc.array(message, { minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 4 });

    await fc.assert(
      fc.asyncProperty(histories, async (generated) => {
        const rows = generated.map((history, chatIndex) => ({
          id: `chat-${chatIndex}`,
          messages: history.map(({ futureFields, ...fields }, index) => ({
            ...Object.fromEntries(Object.entries(futureFields).map(([key, value]) => [`future:${key}`, value])),
            ...fields,
            id: `message-${index}`,
          })),
        }));

        const exported = await ImportExportService.exportAllChats(stubDb(rows));

        expect(exported.chats.map(({ id, messages }) => ({ id, messages }))).toEqual(rows);

        for (const [chatIndex, chat] of exported.chats.entries()) {
          for (const [messageIndex, message] of chat.messages.entries()) {
            expect(message).not.toBe(rows[chatIndex].messages[messageIndex]);
          }
        }
      }),
    );
  });

  it('preserves parts, annotations and attachments on every message', async () => {
    const messages = [
      {
        id: 'm1',
        role: 'user',
        content: 'hello',
        annotations: [{ type: 'chatSummary', summary: 's' }],
        experimental_attachments: [{ name: 'a.png', contentType: 'image/png', url: 'data:image/png;base64,AAA' }],
      },
      {
        id: 'm2',
        role: 'assistant',
        content: '',
        parts: [
          { type: 'text', text: 'hi' },
          {
            type: 'tool-invocation',
            toolInvocation: { toolCallId: 'tc1', toolName: 'bash', args: { cmd: 'ls' }, state: 'result', result: 'ok' },
          },
        ],
        reasoning: 'thought',
      },
    ];

    const exported = await ImportExportService.exportAllChats(stubDb([{ id: 'c1', messages }]));

    expect(exported.chats).toHaveLength(1);
    expect(exported.chats[0].messages).toEqual(messages);
  });

  it('keeps unknown/future message fields instead of dropping them', async () => {
    const messages = [{ id: 'm1', role: 'user', content: 'x', someFutureField: { keep: true } }];

    const exported = await ImportExportService.exportAllChats(stubDb([{ id: 'c1', messages }]));

    expect(exported.chats[0].messages[0]).toHaveProperty('someFutureField', { keep: true });
  });

  it('does not alias the stored message objects', async () => {
    const messages = [{ id: 'm1', role: 'user', content: 'x' }];

    const exported = await ImportExportService.exportAllChats(stubDb([{ id: 'c1', messages }]));

    expect(exported.chats[0].messages[0]).not.toBe(messages[0]);
  });

  it('still fills in chat-level defaults', async () => {
    const exported = await ImportExportService.exportAllChats(
      stubDb([{ id: 'c1', messages: [{ id: 'm1', role: 'user', content: 'x' }] }]),
    );

    expect(exported.chats[0].description).toBe('');
    expect(exported.chats[0].urlId).toBeNull();
    expect(exported.chats[0].metadata).toBeNull();
    expect(exported.exportDate).toBeTruthy();
  });

  it('rejects when the database is missing', async () => {
    await expect(ImportExportService.exportAllChats(undefined as unknown as IDBDatabase)).rejects.toThrow(
      'Database not initialized',
    );
  });
});
