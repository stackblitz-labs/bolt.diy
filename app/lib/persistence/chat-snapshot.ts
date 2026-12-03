import type { FileSystemTree } from '@webcontainer/api';
import { generateId, type UIMessage } from 'ai';
import { createMessage, getMessageText, type AnyPart } from './messageMigration';
import type { Snapshot } from './types';
import type { FileMap } from '~/lib/stores/files';
import type { ContextAnnotation } from '~/types/context';
import { WORK_DIR } from '~/utils/constants';
import { detectProjectCommands } from '~/utils/projectCommands';

export function getSnapshotHistoryRange(messages: UIMessage[], snapshot: Snapshot, rewindId: string | null) {
  const end = rewindId ? messages.findIndex((message) => message.id === rewindId) + 1 : messages.length;
  const snapshotIndex = messages.findIndex((message) => message.id === snapshot.chatIndex);

  const restoresSnapshot =
    snapshotIndex >= 0 && snapshotIndex < end && !(snapshotIndex > 0 && messages[snapshotIndex].id === rewindId);

  return { end, start: restoresSnapshot ? snapshotIndex : -1 };
}

export function prepareSnapshotMessages(
  messages: UIMessage[],
  snapshot: Snapshot,
  { start, end }: ReturnType<typeof getSnapshotHistoryRange>,
) {
  if (start < 0 || snapshot.preserveMessagesOnRestore) {
    return { archived: [], visible: messages.slice(0, end) };
  }

  return {
    archived: messages.slice(0, start + 1),
    visible: [...createSnapshotNotice(messages[start].id, snapshot.summary), ...messages.slice(start + 1, end)],
  };
}

export async function getRestoredProjectCommands(snapshot: Snapshot, messages: UIMessage[]) {
  // Import setup actions are already handled by the message parser.
  const hasSetupActions = messages.some(
    (message) =>
      message.role === 'assistant' && /<boltAction\b[^>]*\btype\s*=\s*["']start["']/.test(getMessageText(message)),
  );

  if (hasSetupActions) {
    return undefined;
  }

  const files = Object.entries(snapshot.files).flatMap(([path, file]) => {
    const relativePath = path.startsWith(WORK_DIR + '/') ? path.slice(WORK_DIR.length + 1) : path;
    return file?.type === 'file' && !relativePath.split('/').includes('node_modules')
      ? [{ path: relativePath, content: file.content }]
      : [];
  });

  const commands = await detectProjectCommands(files);

  return commands.setupCommand || commands.startCommand ? commands : undefined;
}

function createSnapshotNotice(snapshotMessageId: string, summary: Snapshot['summary']): UIMessage[] {
  const restoredAssistantText = 'Bolt restored this chat from a snapshot.';

  const restoredSummary = summary
    ? [
        {
          chatId: snapshotMessageId,
          type: 'chatSummary',
          summary,
        } satisfies ContextAnnotation,
      ]
    : [];

  /*
   * Both shapes written. `annotations` still carries the v4 sentinels
   * and the summary because the v4 readers have not moved yet;
   * metadata.flags and the data-chatSummary part are what v5 reads.
   */
  const restoredParts: AnyPart[] = [
    { type: 'text', text: restoredAssistantText },
    ...(summary
      ? [
          {
            type: 'data-chatSummary',
            data: {
              chatId: snapshotMessageId,
              summary,
            },
          },
        ]
      : []),
  ];

  return [
    createMessage({
      id: generateId(),
      role: 'user',
      text: `Restore project from snapshot`,
      flags: ['no-store', 'hidden'],
    }) as UIMessage,
    {
      ...(createMessage({
        id: snapshotMessageId,
        role: 'assistant',
        text: restoredAssistantText,
        flags: ['no-store'],
      }) as UIMessage),

      /*
       * v5 removed UIMessage.annotations, so the summary now travels
       * as a data-chatSummary part (above) and the 'no-store' flag
       * as metadata.flags (set by createMessage). The legacy
       * `annotations` mirror is preserved so a downgrade still
       * works, which is why this object literal is cast.
       */
      parts: restoredParts as unknown as UIMessage['parts'],
      annotations: ['no-store', ...restoredSummary],
    } as unknown as UIMessage,
  ];
}

export function buildSnapshotTree(entries: Array<[string, FileMap[string]]>, workdir: string) {
  const tree: FileSystemTree = Object.create(null);
  const restoredFiles: FileMap = {};
  const workdirPrefix = workdir + '/';

  for (const [filePath, value] of entries) {
    if (!value) {
      continue;
    }

    const relativePath = filePath.startsWith(workdirPrefix) ? filePath.slice(workdirPrefix.length) : filePath;
    const segments = relativePath.split('/').filter((segment) => segment && segment !== '.');
    const name = segments.pop();

    if (!name) {
      continue;
    }

    if (name === '..' || segments.includes('..')) {
      throw new Error('Invalid snapshot path: ' + filePath);
    }

    let directory = tree;

    for (const segment of segments) {
      const entry = (directory[segment] ??= { directory: Object.create(null) });

      if (!('directory' in entry)) {
        throw new Error('Invalid snapshot directory: ' + filePath);
      }

      directory = entry.directory;
    }

    if (value.type === 'folder') {
      directory[name] ??= { directory: Object.create(null) };
    } else {
      directory[name] = {
        file: {
          contents: value.isBinary
            ? Uint8Array.from(atob(value.content), (character) => character.charCodeAt(0))
            : value.content,
        },
      };
    }

    restoredFiles[workdirPrefix + [...segments, name].join('/')] = value;
  }

  return { tree, restoredFiles };
}
