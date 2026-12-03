import type { FileSystemTree } from '@webcontainer/api';
import { generateId, type UIMessage } from 'ai';
import { atom } from 'nanostores';
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams, useSearchParams, type NavigateFunction } from 'react-router';
import { toast } from 'react-toastify';
import { getCachedMessages, getCachedSnapshot, invalidateChatCache } from './chatCache';
import { createChatSaveQueue } from './chatSaveQueue';
import {
  getMessagesById,
  getMessagesByIdRaw,
  getMessagesByUrlIdRaw,
  openDatabase,
  setMessages,
  duplicateChat,
  createChatFromMessages,
  createChatWithNextId,
  setSnapshot,
  type IChatMetadata,
} from './db';
import { createMessage, getMessageAnnotations, getMessageText, hasMessageFlag, type AnyPart } from './messageMigration';
import type { Snapshot } from './types';
import type { FileMap } from '~/lib/stores/files';
import { logStore } from '~/lib/stores/logs'; // Import logStore
import { workbenchStore } from '~/lib/stores/workbench';
import { webcontainer } from '~/lib/webcontainer';
import { markWorkspaceUsed } from '~/lib/webcontainer/workspace-usage';
import type { ContextAnnotation } from '~/types/context';
import { MODEL_REGEX, PROVIDER_REGEX, WORK_DIR } from '~/utils/constants';
import { detectProjectCommands, type ProjectCommands } from '~/utils/projectCommands';

export interface ChatHistoryItem {
  id: string;
  urlId?: string;
  description?: string;
  messages: UIMessage[];
  timestamp: string;
  metadata?: IChatMetadata;
}

export type ChatHistoryEntry = Pick<ChatHistoryItem, 'id' | 'timestamp'> & {
  urlId: string;
  description: string;
  useRecordId?: boolean;
};

export function getChatHistoryTitle({ description, messages }: Pick<ChatHistoryItem, 'description' | 'messages'>) {
  if (description?.trim()) {
    return description;
  }

  const prompt = messages.find((message) => message.role === 'user' && !hasMessageFlag(message, 'hidden'));
  const text = prompt ? getMessageText(prompt).replace(MODEL_REGEX, '').replace(PROVIDER_REGEX, '') : '';

  return text.trim().replace(/\s+/g, ' ').slice(0, 100) || 'Untitled chat';
}

const persistenceEnabled = !import.meta.env.VITE_DISABLE_PERSISTENCE;

export const db = persistenceEnabled && typeof window !== 'undefined' ? await openDatabase() : undefined;

export const chatId = atom<string | undefined>(undefined);
chatId.listen(() => {
  workbenchStore.projectGeneration.set(workbenchStore.projectGeneration.get() + 1);
});
export const description = atom<string | undefined>(undefined);
export const chatMetadata = atom<IChatMetadata | undefined>(undefined);

let filesystemTransitionQueue: Promise<void> = Promise.resolve();

function serializeFilesystemTransition<T>(operation: () => Promise<T>): Promise<T> {
  const transition = filesystemTransitionQueue.then(operation, operation);
  filesystemTransitionQueue = transition.then(
    () => undefined,
    () => undefined,
  );

  return transition;
}

export function useChatHistory({ loadHistory = true }: { loadHistory?: boolean } = {}) {
  const navigate = useNavigate();
  const { id: mixedId } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  const useRecordId = searchParams.get('by') === 'record';
  const persistenceRoute = mixedId && (useRecordId ? `record:${mixedId}` : `url:${mixedId}`);

  const [archivedMessages, setArchivedMessages] = useState<UIMessage[]>([]);
  const [initialMessages, setInitialMessages] = useState<UIMessage[]>([]);
  const [restoredProject, setRestoredProject] = useState<ProjectCommands>();
  const [ready, setReady] = useState<boolean>(false);
  const chatUrlIdRef = useRef<string | undefined>(undefined);

  /*
   * Whether `initialMessages` belong to a different chat than the one that was
   * on screen. Consumers that keep their own per-chat state, such as the message
   * parser, need it to tell a switch apart from a re-read of the same chat.
   */
  const [chatChanged, setChatChanged] = useState(false);

  /*
   * The chat the messages, artifacts and files on screen belong to. Keyed on the
   * persisted record rather than on the route, because storeMessageHistory moves
   * a chat that is already on screen to /chat/<id> with history.replaceState,
   * which the router does pick up. That re-run is not a switch.
   */
  const loadedChatIdRef = useRef<string | undefined>(undefined);
  const loadGenerationRef = useRef(0);
  const routeHandoffChatIdRef = useRef<string | undefined>(undefined);
  const pendingChatCreationRef = useRef<Promise<{ id: string; urlId?: string }> | undefined>(undefined);
  const pendingChatNavigationRef = useRef<{ id: string; urlId?: string } | undefined>(undefined);
  const [messageHistoryQueue] = useState(createChatSaveQueue);
  const messageHistoryGenerationRef = useRef(0);
  const persistenceRouteRef = useRef(persistenceRoute);
  const persistenceMountedRef = useRef(false);

  useLayoutEffect(() => {
    persistenceMountedRef.current = true;

    return () => {
      persistenceMountedRef.current = false;
      messageHistoryGenerationRef.current++;
      messageHistoryQueue.discardCheckpoint();
    };
  }, [messageHistoryQueue]);

  useLayoutEffect(() => {
    if (persistenceRouteRef.current !== persistenceRoute) {
      persistenceRouteRef.current = persistenceRoute;
      messageHistoryGenerationRef.current++;
      messageHistoryQueue.discardCheckpoint();
    }
  }, [persistenceRoute, messageHistoryQueue]);

  useEffect(() => {
    let cleanup: () => void = () => undefined;

    /*
     * Export/duplicate consumers do not own the chat or its filesystem.
     * Only Chat loads history and manages workbench transitions.
     */
    if (!loadHistory) {
      setReady(true);

      return cleanup;
    }

    const generation = ++loadGenerationRef.current;
    const isCurrentLoad = () => loadGenerationRef.current === generation;

    cleanup = () => {
      if (isCurrentLoad()) {
        loadGenerationRef.current++;
      }
    };

    if (!db) {
      setReady(true);

      if (persistenceEnabled) {
        const error = new Error('Chat persistence is unavailable');
        logStore.logError('Chat persistence initialization failed', error);
        toast.error('Chat persistence is unavailable');
      }

      return cleanup;
    }

    if (mixedId) {
      if (!routeHandoffChatIdRef.current) {
        setReady(false);
      }

      const loadMessages = useRecordId ? getMessagesById : getCachedMessages;

      loadMessages(db, mixedId)
        .then(async (storedMessages) => {
          const snapshot = storedMessages ? await getCachedSnapshot(db, storedMessages.id) : undefined;

          return [storedMessages, snapshot] as const;
        })
        .then(async ([storedMessages, snapshot]) => {
          if (!isCurrentLoad()) {
            return;
          }

          if (storedMessages && storedMessages.messages.length > 0) {
            if (routeHandoffChatIdRef.current === storedMessages.id && loadedChatIdRef.current === storedMessages.id) {
              /*
               * A new chat has just been persisted and its route is catching
               * up. Keep ChatImpl mounted and retain its completed live state.
               */
              routeHandoffChatIdRef.current = undefined;
              setChatChanged(false);
              setReady(true);

              return;
            }

            /*
             * Keyed on the persisted record, not on the route. The effect also
             * re-runs for a rewind or a `?prompt=` navigation within the same
             * chat, and those must not empty the project.
             */
            const switchedChat = loadedChatIdRef.current !== storedMessages.id;

            /*
             * Emptied before anything of the incoming chat is written, so the
             * messages, the artifacts and the container never describe different
             * chats.
             */
            if (switchedChat) {
              await serializeFilesystemTransition(async () => {
                if (isCurrentLoad()) {
                  await workbenchStore.resetWorkbench(isCurrentLoad);
                }
              });

              if (!isCurrentLoad()) {
                return;
              }
            }

            /*
             * const snapshotStr = localStorage.getItem(`snapshot:${mixedId}`); // Remove localStorage usage
             * const snapshot: Snapshot = snapshotStr ? JSON.parse(snapshotStr) : { chatIndex: 0, files: {} }; // Use snapshot from DB
             */
            const validSnapshot: Snapshot = snapshot || { chatIndex: '', files: {} }; // Ensure snapshot is not undefined
            const summary = validSnapshot.summary;

            const rewindId = searchParams.get('rewindTo');

            let startingIdx = -1;

            const endingIdx = rewindId
              ? storedMessages.messages.findIndex((m) => m.id === rewindId) + 1
              : storedMessages.messages.length;

            const snapshotIndex = storedMessages.messages.findIndex((m) => m.id === validSnapshot.chatIndex);

            if (snapshotIndex >= 0 && snapshotIndex < endingIdx) {
              startingIdx = snapshotIndex;
            }

            if (snapshotIndex > 0 && storedMessages.messages[snapshotIndex].id == rewindId) {
              startingIdx = -1;
            }

            let filteredMessages = storedMessages.messages.slice(startingIdx + 1, endingIdx);
            let archivedMessages: UIMessage[] = [];
            let restoredProject: ProjectCommands | undefined;

            if (startingIdx >= 0) {
              archivedMessages = storedMessages.messages.slice(0, startingIdx + 1);
            }

            if (startingIdx >= 0 && (switchedChat || rewindId)) {
              await restoreSnapshot(validSnapshot, isCurrentLoad);

              if (!isCurrentLoad()) {
                return;
              }
            }

            if (startingIdx >= 0 && validSnapshot.preserveMessagesOnRestore) {
              archivedMessages = [];
              filteredMessages = storedMessages.messages.slice(0, endingIdx);
            } else if (startingIdx >= 0) {
              const restoredAssistantText = 'Bolt restored this chat from a snapshot.';

              const restoredSummary = summary
                ? [
                    {
                      chatId: storedMessages.messages[snapshotIndex].id,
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
                          chatId: storedMessages.messages[snapshotIndex].id,
                          summary,
                        },
                      },
                    ]
                  : []),
              ];

              filteredMessages = [
                createMessage({
                  id: generateId(),
                  role: 'user',
                  text: `Restore project from snapshot`,
                  flags: ['no-store', 'hidden'],
                }) as UIMessage,
                {
                  ...(createMessage({
                    id: storedMessages.messages[snapshotIndex].id,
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

                ...filteredMessages,
              ];
            }

            if (startingIdx >= 0 && switchedChat) {
              // Existing import setup actions are already handled by the message parser.
              const hasSetupActions = filteredMessages.some(
                (message) =>
                  message.role === 'assistant' &&
                  /<boltAction\b[^>]*\btype\s*=\s*["']start["']/.test(getMessageText(message)),
              );

              if (!hasSetupActions) {
                const files = Object.entries(validSnapshot.files).flatMap(([path, file]) => {
                  const relativePath = path.startsWith(`${WORK_DIR}/`) ? path.slice(WORK_DIR.length + 1) : path;
                  return file?.type === 'file' && !relativePath.split('/').includes('node_modules')
                    ? [{ path: relativePath, content: file.content }]
                    : [];
                });

                const commands = await detectProjectCommands(files);

                if (commands.setupCommand || commands.startCommand) {
                  restoredProject = commands;
                }
              }
            }

            if (!isCurrentLoad()) {
              return;
            }

            loadedChatIdRef.current = storedMessages.id;
            setArchivedMessages(archivedMessages);
            setChatChanged(switchedChat);
            setRestoredProject(restoredProject);
            setInitialMessages(filteredMessages);

            chatUrlIdRef.current = storedMessages.urlId;
            description.set(getChatHistoryTitle(storedMessages));
            chatId.set(storedMessages.id);
            chatMetadata.set(storedMessages.metadata);
          } else {
            navigate('/', { replace: true });
          }

          setReady(true);
        })
        .catch(async (error) => {
          if (!isCurrentLoad()) {
            return;
          }

          console.error(error);

          logStore.logError('Failed to load chat messages or snapshot', error);
          toast.error('Failed to load chat: ' + (error instanceof Error ? error.message : 'Unknown error'));

          try {
            await serializeFilesystemTransition(async () => {
              if (isCurrentLoad()) {
                await workbenchStore.resetWorkbench(isCurrentLoad);
              }
            });
          } catch (resetError) {
            logStore.logError('Failed to reset the workbench after a chat load error', resetError);
          }

          if (!isCurrentLoad()) {
            return;
          }

          loadedChatIdRef.current = undefined;
          routeHandoffChatIdRef.current = undefined;
          setInitialMessages([]);
          setArchivedMessages([]);
          setRestoredProject(undefined);
          setChatChanged(true);
          chatUrlIdRef.current = undefined;
          description.set(undefined);
          chatId.set(undefined);
          chatMetadata.set(undefined);
          setReady(true);
        });
    } else {
      /*
       * Persistence claims a chat before its first response finishes, while
       * navigation remains deferred on `/`. A home query refresh is still
       * that live chat and must not cancel its generation or clear its files.
       */
      if (pendingChatNavigationRef.current?.id === loadedChatIdRef.current && loadedChatIdRef.current) {
        setChatChanged(false);
        setReady(true);

        return cleanup;
      }

      // Clean reset when switching to a fresh chat (e.g., /)
      const leftChat = loadedChatIdRef.current !== undefined;

      if (leftChat) {
        loadedChatIdRef.current = undefined;
      }

      setReady(false);

      void serializeFilesystemTransition(async () => {
        if (leftChat && isCurrentLoad()) {
          await workbenchStore.resetWorkbench(isCurrentLoad);
        }
      })
        .then(() => {
          if (isCurrentLoad()) {
            setReady(true);
          }
        })
        .catch((error) => {
          logStore.logError('Failed to empty the workbench', error);

          if (isCurrentLoad()) {
            setReady(true);
          }
        });

      setChatChanged(leftChat);
      setArchivedMessages([]);
      setInitialMessages([]);
      setRestoredProject(undefined);
      chatUrlIdRef.current = undefined;
      description.set(undefined);
      chatId.set(undefined);
      chatMetadata.set(undefined);
    }

    return cleanup;
  }, [loadHistory, mixedId, useRecordId, db, navigate, searchParams]);

  const takeSnapshot = useCallback(
    async (chatRecordId: string, chatIdx: string, files: FileMap, chatSummary?: string) => {
      if (!chatRecordId || !db) {
        return;
      }

      const snapshot: Snapshot = {
        chatIndex: chatIdx,
        files,
        summary: chatSummary,
      };

      // localStorage.setItem(`snapshot:${id}`, JSON.stringify(snapshot)); // Remove localStorage usage
      try {
        await setSnapshot(db, chatRecordId, snapshot);
      } catch (error) {
        console.error('Failed to save snapshot:', error);
        toast.error('Failed to save chat snapshot.');
        throw error;
      }
    },
    [db],
  );

  const restoreSnapshot = useCallback(async (snapshot: Snapshot, isCurrentLoad: () => boolean) => {
    const entries = Object.entries(snapshot.files ?? {});

    if (!entries.some(([, entry]) => entry)) {
      return;
    }

    await serializeFilesystemTransition(async () => {
      if (!isCurrentLoad()) {
        return;
      }

      const container = await webcontainer;

      if (!isCurrentLoad()) {
        return;
      }

      const tree: FileSystemTree = Object.create(null);
      const restoredFiles: FileMap = {};
      const workdirPrefix = container.workdir + '/';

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

      // A single mount avoids one filesystem round trip per entry.
      markWorkspaceUsed(container);
      await container.mount(tree);

      if (isCurrentLoad()) {
        workbenchStore.files.set({ ...workbenchStore.files.get(), ...restoredFiles });
      }
    });
  }, []);

  return {
    ready,
    openingSavedChat: Boolean(mixedId && !ready),
    initialMessages,
    archivedMessages,
    restoredProject,
    chatChanged,
    updateChatMestaData: async (metadata: IChatMetadata) => {
      const id = chatId.get();

      if (!db || !id) {
        return;
      }

      try {
        await setMessages(db, id, initialMessages, chatUrlIdRef.current, description.get(), undefined, metadata);
        chatMetadata.set(metadata);
      } catch (error) {
        toast.error('Failed to update chat metadata');
        console.error(error);
      }
    },
    storeMessageHistory: (messages: UIMessage[], isStreaming = false) => {
      if (!persistenceMountedRef.current || persistenceRouteRef.current !== persistenceRoute) {
        return Promise.resolve();
      }

      const messageHistoryGeneration = messageHistoryGenerationRef.current;

      const persistMessageHistory = async () => {
        if (!db || messages.length === 0 || messageHistoryGeneration !== messageHistoryGenerationRef.current) {
          return;
        }

        const { firstArtifact } = workbenchStore;
        messages = messages.filter((m) => !hasMessageFlag(m, 'no-store'));

        if (messages.length === 0) {
          return;
        }

        let persistedUrlId = chatUrlIdRef.current;

        let chatSummary: string | undefined = undefined;

        const lastMessage = messages[messages.length - 1];

        if (lastMessage.role === 'assistant') {
          const chatSummaryAnnotation = getMessageAnnotations(lastMessage).find(
            (annotation) => annotation.type === 'chatSummary',
          );

          if (chatSummaryAnnotation) {
            chatSummary = chatSummaryAnnotation.summary as string;
          }
        }

        if (!description.get()?.trim()) {
          description.set(getChatHistoryTitle({ description: firstArtifact?.title, messages }));
        }

        // Ensure chatId.get() is used here as well
        const creatingNewChat = initialMessages.length === 0 && !chatId.get();

        let createdChat: { id: string; urlId?: string } | undefined;
        let ownsChatCreation = false;

        if (creatingNewChat) {
          let creationPromise = pendingChatCreationRef.current;

          if (!creationPromise) {
            ownsChatCreation = true;

            const artifactUrlId = firstArtifact?.id;

            creationPromise = createChatWithNextId(
              db,
              [...archivedMessages, ...messages],
              artifactUrlId,
              description.get(),
              chatMetadata.get(),
              Boolean(artifactUrlId),
            );
            pendingChatCreationRef.current = creationPromise;
          }

          try {
            createdChat = await creationPromise;
          } finally {
            if (ownsChatCreation && pendingChatCreationRef.current === creationPromise) {
              pendingChatCreationRef.current = undefined;
            }
          }

          if (messageHistoryGeneration !== messageHistoryGenerationRef.current) {
            return;
          }

          persistedUrlId = createdChat.urlId;

          if (ownsChatCreation) {
            const nextId = createdChat.id;

            // Claim the persisted identity before announcing the new chat or navigating to it.
            loadedChatIdRef.current = nextId;
            chatUrlIdRef.current = persistedUrlId;
            pendingChatNavigationRef.current = createdChat;
            chatId.set(nextId);
          }
        }

        // Ensure chatId.get() is used for the final setMessages call
        const finalChatId = createdChat?.id ?? chatId.get();

        if (!finalChatId) {
          console.error('Cannot save messages, chat ID is not set.');
          toast.error('Failed to save chat messages: Chat ID missing.');

          return;
        }

        if (!createdChat || !ownsChatCreation) {
          await setMessages(
            db,
            finalChatId,
            [...archivedMessages, ...messages],
            persistedUrlId,
            description.get(),
            undefined,
            chatMetadata.get(),
          );
        }

        /*
         * The IndexedDB write may finish after a route change; invalidate its
         * cache as soon as it commits even when this job is now stale.
         */
        invalidateChatCache(finalChatId);

        if (persistedUrlId) {
          invalidateChatCache(persistedUrlId);
        }

        if (messageHistoryGeneration !== messageHistoryGenerationRef.current) {
          return;
        }

        if (!isStreaming) {
          /*
           * Final file actions and assistant tool calls must finish before the
           * snapshot is captured, otherwise a newer chat record can point at an
           * older or empty filesystem snapshot after reload.
           */
          await workbenchStore.waitForExecutionQueue();

          if (messageHistoryGeneration !== messageHistoryGenerationRef.current) {
            return;
          }

          await takeSnapshot(finalChatId, messages[messages.length - 1].id, workbenchStore.files.get(), chatSummary);
          invalidateChatCache(finalChatId);

          if (persistedUrlId) {
            invalidateChatCache(persistedUrlId);
          }
        }

        if (!isStreaming && pendingChatNavigationRef.current?.id === finalChatId) {
          const pendingNavigation = pendingChatNavigationRef.current;
          pendingChatNavigationRef.current = undefined;
          routeHandoffChatIdRef.current = pendingNavigation.id;
          navigateChat(pendingNavigation.urlId || pendingNavigation.id, navigate);
        }
      };

      return messageHistoryQueue.submit(persistMessageHistory, isStreaming);
    },
    duplicateCurrentChat: async (listItemId: string) => {
      if (!db || !listItemId) {
        return;
      }

      try {
        const newId = await duplicateChat(db, listItemId);
        navigate(`/chat/${newId}`);
        toast.success('Chat duplicated successfully');
      } catch (error) {
        toast.error('Failed to duplicate chat');
        console.log(error);
      }
    },
    importChat: async (description: string, messages: UIMessage[], metadata?: IChatMetadata) => {
      if (!db) {
        return;
      }

      try {
        const newId = await createChatFromMessages(db, description, messages, metadata);
        navigate(`/chat/${newId}`);
        toast.success('Chat imported successfully');
      } catch (error) {
        if (error instanceof Error) {
          toast.error('Failed to import chat: ' + error.message);
        } else {
          toast.error('Failed to import chat');
        }
      }
    },
    exportChat: async (id?: string) => {
      const recordId = id ?? loadedChatIdRef.current ?? (useRecordId ? mixedId : undefined);

      if (!db) {
        return;
      }

      /*
       * Raw read on purpose: this is a backup, so it must reproduce the stored
       * record exactly rather than a migrated view of it.
       */
      const chat = recordId
        ? await getMessagesByIdRaw(db, recordId)
        : mixedId && ((await getMessagesByUrlIdRaw(db, mixedId)) || (await getMessagesByIdRaw(db, mixedId)));

      if (!chat) {
        return;
      }

      const chatData = {
        messages: chat.messages,
        description: chat.description,
        exportDate: new Date().toISOString(),
      };

      const blob = new Blob([JSON.stringify(chatData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `chat-${new Date().toISOString()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },
  };
}

function navigateChat(nextId: string, navigate: NavigateFunction) {
  const url = new URL(window.location.href);
  url.pathname = `/chat/${nextId}`;

  if (url.searchParams.get('by') === 'record') {
    url.searchParams.delete('by');
  }

  navigate(`${url.pathname}${url.search}${url.hash}`, { replace: true });
}
