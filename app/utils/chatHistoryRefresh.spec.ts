import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { shouldPreserveChatMessagesOnRefresh } from './chatHistoryRefresh';

describe('shouldPreserveChatMessagesOnRefresh', () => {
  it('preserves live history only when refreshing an already hydrated, nonempty chat (6358436, 61da830)', () => {
    const nonempty = fc.integer({ min: 1, max: 10_000 });

    fc.assert(
      fc.property(nonempty, nonempty, (currentMessageCount, storedMessageCount) => {
        const hydrated = {
          currentMessageCount,
          storedMessageCount,
          chatChanged: false,
          hasAppliedInitialMessages: true,
        };

        expect(shouldPreserveChatMessagesOnRefresh(hydrated)).toBe(true);
        expect(shouldPreserveChatMessagesOnRefresh({ ...hydrated, chatChanged: true })).toBe(false);
        expect(shouldPreserveChatMessagesOnRefresh({ ...hydrated, hasAppliedInitialMessages: false })).toBe(false);
        expect(shouldPreserveChatMessagesOnRefresh({ ...hydrated, currentMessageCount: 0 })).toBe(false);
        expect(shouldPreserveChatMessagesOnRefresh({ ...hydrated, storedMessageCount: 0 })).toBe(false);
      }),
    );
  });

  it('preserves live messages when the same chat is re-read after saving', () => {
    expect(
      shouldPreserveChatMessagesOnRefresh({
        chatChanged: false,
        currentMessageCount: 3,
        storedMessageCount: 2,
        hasAppliedInitialMessages: true,
      }),
    ).toBe(true);
  });

  it('resets messages when switching chats or hydrating an empty chat', () => {
    expect(
      shouldPreserveChatMessagesOnRefresh({
        chatChanged: true,
        currentMessageCount: 3,
        storedMessageCount: 2,
        hasAppliedInitialMessages: true,
      }),
    ).toBe(false);
    expect(
      shouldPreserveChatMessagesOnRefresh({
        chatChanged: false,
        currentMessageCount: 0,
        storedMessageCount: 2,
        hasAppliedInitialMessages: true,
      }),
    ).toBe(false);
    expect(
      shouldPreserveChatMessagesOnRefresh({
        chatChanged: false,
        currentMessageCount: 2,
        storedMessageCount: 2,
        hasAppliedInitialMessages: false,
      }),
    ).toBe(false);
  });
});
