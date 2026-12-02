import { useCallback, useState } from 'react';
import { getMessageText } from '~/lib/persistence/messageMigration';
import { EnhancedStreamingMessageParser } from '~/lib/runtime/enhanced-message-parser';
import type { ActionCallbackData } from '~/lib/runtime/message-parser';
import { workbenchStore } from '~/lib/stores/workbench';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('useMessageParser');

/*
 * History replay parses every stored action synchronously. When it is off,
 * file actions can follow the model and focus each file as it is written. When
 * it is on, the editor stays on the user's current tab instead of cycling
 * through the project one file at a time.
 */
let autoSelectFiles = true;

/*
 * History actions are collected during parsing and applied as one filesystem
 * batch instead of running the workbench action queue once per file.
 */
let historyActionCollector: ActionCallbackData[] | undefined;

/*
 * The parser deduplicates callbacks per message id, but the enhanced parser
 * still rescans the full text before it notices. Keep a set so live sampling
 * does not re-walk a large historical message that was already parsed.
 */
const historyParsedMessageIds = new Set<string>();

const messageParser = new EnhancedStreamingMessageParser({
  callbacks: {
    onArtifactOpen: (data) => {
      logger.trace('onArtifactOpen', data);

      workbenchStore.showWorkbench.set(true);
      workbenchStore.addArtifact(data);
    },
    onArtifactClose: (data) => {
      logger.trace('onArtifactClose');

      workbenchStore.updateArtifact(data, { closed: true });
    },
    onActionOpen: (data) => {
      logger.trace('onActionOpen', data.action);

      /*
       * File actions are streamed, so we add them immediately to show progress
       * Shell actions are complete when created by enhanced parser, so we wait for close
       */
      if (data.action.type === 'file') {
        if (historyActionCollector) {
          workbenchStore.addHistoryAction(data);
        } else {
          workbenchStore.addAction(data);
        }
      }
    },
    onActionClose: (data) => {
      logger.trace('onActionClose', data.action);

      if (historyActionCollector) {
        workbenchStore.addHistoryAction(data);
        historyActionCollector.push(data);

        return;
      }

      /*
       * Add non-file actions (shell, build, start, etc.) when they close
       * Enhanced parser creates complete shell actions, so they're ready to execute
       */
      if (data.action.type !== 'file') {
        workbenchStore.addAction(data);
      }

      workbenchStore.runAction(data, false, { autoSelectFile: autoSelectFiles });
    },
    onActionStream: (data) => {
      logger.trace('onActionStream', data.action);

      if (historyActionCollector) {
        return;
      }

      workbenchStore.runAction(data, true, { autoSelectFile: autoSelectFiles });
    },
  },
});

export function useMessageParser() {
  const [parsedMessages, setParsedMessages] = useState<{ [key: number]: string }>({});

  /**
   * Drops the parser state and everything it has rendered so far.
   *
   * Required when another chat's history is loaded: the parser only emits the
   * artifact and action callbacks once per message id, so without a reset the
   * incoming chat would render on top of the outgoing one's output.
   */
  const resetParsedMessages = useCallback(() => {
    messageParser.reset();
    historyParsedMessageIds.clear();
    setParsedMessages({});
  }, []);

  const parseMessages = useCallback(
    (
      messages: { id: string; role?: string }[],
      isLoading: boolean,
      allowCodeActions = true,
      options?: { autoSelectFile?: boolean; batchActions?: boolean },
    ) => {
      const additions: [number, string][] = [];
      const previousAutoSelectFiles = autoSelectFiles;
      const previousHistoryActionCollector = historyActionCollector;
      const collectedActions: ActionCallbackData[] = [];

      autoSelectFiles = options?.autoSelectFile ?? true;
      historyActionCollector = options?.batchActions ? collectedActions : undefined;

      try {
        for (const [index, message] of messages.entries()) {
          if (historyParsedMessageIds.has(message.id)) {
            continue;
          }

          if (message.role === 'assistant' || message.role === 'user') {
            const messageText = getMessageText(message);

            const parserText = allowCodeActions
              ? messageText
              : messageText
                  .replace(/<boltArtifact\b[^>]*>[\s\S]*?<\/boltArtifact\s*>/gi, '')
                  .replace(/<boltAction\b[^>]*>[\s\S]*?<\/boltAction\s*>/gi, '');
            const newParsedContent =
              message.role === 'assistant' && options?.batchActions
                ? messageParser.parseHistory(message.id, parserText)
                : messageParser.parse(message.id, parserText, message.role === 'assistant' && !isLoading);

            if (newParsedContent) {
              additions.push([index, newParsedContent]);
            }

            if (options?.batchActions) {
              historyParsedMessageIds.add(message.id);
            }
          }
        }
      } finally {
        autoSelectFiles = previousAutoSelectFiles;
        historyActionCollector = previousHistoryActionCollector;
      }

      if (collectedActions.length > 0) {
        void workbenchStore.restoreHistoryActions(collectedActions).catch((error) => {
          logger.error('Failed to restore history actions', error);
        });
      }

      if (additions.length > 0) {
        setParsedMessages((previous) => {
          const next = { ...previous };

          for (const [index, content] of additions) {
            next[index] = (next[index] || '') + content;
          }

          return next;
        });
      }
    },
    [],
  );

  return { parsedMessages, parseMessages, resetParsedMessages };
}
