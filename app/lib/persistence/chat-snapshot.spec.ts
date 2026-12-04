import type { UIMessage } from 'ai';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { getSnapshotHistoryRange, prepareSnapshotMessages } from './chat-snapshot';

it('limits restored checkpoint history to the selected message and excludes later messages (5a8cc1e)', () => {
  fc.assert(
    fc.property(fc.integer({ min: 2, max: 20 }), fc.nat(), fc.nat(), (length, firstIndex, secondIndex) => {
      const snapshotIndex = firstIndex % length;
      const rewindIndex = secondIndex % length;

      const messages = Array.from({ length }, (_, index) => ({
        id: `message-${index}`,
        role: 'assistant' as const,
        parts: [],
      })) as UIMessage[];

      const snapshot = { chatIndex: messages[snapshotIndex].id, files: {} };
      const rewindId = messages[rewindIndex].id;
      const range = getSnapshotHistoryRange(messages, snapshot, rewindId);
      const { archived, visible } = prepareSnapshotMessages(messages, snapshot, range);
      const end = rewindIndex + 1;

      expect(range).toEqual({ end, start: snapshotIndex <= rewindIndex ? snapshotIndex : -1 });

      if (snapshotIndex <= rewindIndex) {
        expect(archived.map(({ id }) => id)).toEqual(messages.slice(0, snapshotIndex + 1).map(({ id }) => id));
        expect(visible.slice(2).map(({ id }) => id)).toEqual(
          messages.slice(snapshotIndex + 1, end).map(({ id }) => id),
        );
      } else {
        expect(visible.map(({ id }) => id)).toEqual(messages.slice(0, end).map(({ id }) => id));
      }
    }),
  );
});
