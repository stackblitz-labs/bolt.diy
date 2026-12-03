import type { UIMessage } from 'ai';
import { atom } from 'nanostores';
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams, useSearchParams, type NavigateFunction } from 'react-router';
import { toast } from 'react-toastify';
import {
  buildSnapshotTree,
  getRestoredProjectCommands,
  getSnapshotHistoryRange,
  prepareSnapshotMessages,
} from './chat-snapshot';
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
  getArchivedSnapshot,
  setSnapshot,
  type IChatMetadata,
} from './db';
import { getMessageAnnotations, getMessageText, hasMessageFlag } from './messageMigration';
import type { Snapshot } from './types';
import type { FileMap } from '~/lib/stores/files';
import { logStore } from '~/lib/stores/logs'; // Import logStore
import { workbenchStore } from '~/lib/stores/workbench';
import { webcontainer } from '~/lib/webcontainer';
import { markWorkspaceUsed } from '~/lib/webcontainer/workspace-usage';
import { MODEL_REGEX, PROVIDER_REGEX } from '~/utils/constants';
import { downloadBlob } from '~/utils/downloadBlob';
import type { ProjectCommands } from '~/utils/projectCommands';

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
  const requestedRewindId = searchParams.get('rewindTo');
  const persistenceRoute = mixedId && JSON.stringify([mixedId, useRecordId, requestedRewindId]);

  const [archivedMessages, setArchivedMessages] = useState<UIMessage[]>([]);
  const [initialMessages, setInitialMessages] = useState<UIMessage[]>([]);
  const [restoredProject, setRestoredProject] = useState<ProjectCommands>();
  const [ready, setReady] = useState<boolean>(false);
  const chatUrlIdRef = useRef<string | undefined>(undefined);

  /*
   * Whether `initialMessages` replace the previous transcript and workbench.
   * The parser needs to reset on chat switches and rewind transitions.
   */
  const [chatChanged, setChatChanged] = useState(false);

  /*
   * The chat the messages, artifacts and files on screen belong to. Keyed on the
   * persisted record rather than on the route, because storeMessageHistory moves
   * a chat that is already on screen to /chat/<id> with history.replaceState,
   * which the router does pick up. That re-run is not a switch.
   */
  const loadedChatIdRef = useRef<string | undefined>(undefined);
  const loadedRewindIdRef = useRef<string | null>(null);

  // A superseded route can leave cleanup pending after the loaded chat ID is cleared.
  const workbenchResetPendingRef = useRef(false);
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
            const { messages } = storedMessages;
            const rewindId = messages.some((message) => message.id === requestedRewindId) ? requestedRewindId : null;

            if (
              !rewindId &&
              !workbenchResetPendingRef.current &&
              routeHandoffChatIdRef.current === storedMessages.id &&
              loadedChatIdRef.current === storedMessages.id
            ) {
              /*
               * A new chat has just been persisted and its route is catching
               * up. Keep ChatImpl mounted and retain its completed live state.
               */
              routeHandoffChatIdRef.current = undefined;
              setChatChanged(false);
              setReady(true);

              return;
            }

            const replaceProject =
              workbenchResetPendingRef.current ||
              loadedChatIdRef.current !== storedMessages.id ||
              loadedRewindIdRef.current !== rewindId;

            let validSnapshot: Snapshot = snapshot || { chatIndex: '', files: {} };
            let range = getSnapshotHistoryRange(messages, validSnapshot, rewindId);

            if (rewindId && range.start < range.end - 1) {
              const checkpoint = await getArchivedSnapshot(
                db,
                storedMessages.id,
                messages.slice(range.start + 1, range.end),
              );

              if (!isCurrentLoad()) {
                return;
              }

              if (checkpoint) {
                validSnapshot = checkpoint;
                range = getSnapshotHistoryRange(messages, validSnapshot, rewindId);
              }
            }

            if (replaceProject) {
              await serializeFilesystemTransition(async () => {
                if (isCurrentLoad()) {
                  workbenchResetPendingRef.current = true;
                  loadedChatIdRef.current = undefined;
                  await workbenchStore.resetWorkbench(isCurrentLoad);
                }
              });

              if (!isCurrentLoad()) {
                return;
              }
            }

            if (range.start >= 0 && replaceProject) {
              await restoreSnapshot(validSnapshot, isCurrentLoad);

              if (!isCurrentLoad()) {
                return;
              }
            }

            const { visible, archived } = prepareSnapshotMessages(messages, validSnapshot, range);

            const restoredProject =
              range.start >= 0 && replaceProject ? await getRestoredProjectCommands(validSnapshot, visible) : undefined;

            if (!isCurrentLoad()) {
              return;
            }

            loadedChatIdRef.current = storedMessages.id;
            loadedRewindIdRef.current = rewindId;
            workbenchResetPendingRef.current = false;
            setArchivedMessages(archived);
            setChatChanged(replaceProject);
            setRestoredProject(restoredProject);
            setInitialMessages(visible);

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
                workbenchResetPendingRef.current = true;
                await workbenchStore.resetWorkbench(isCurrentLoad);

                if (isCurrentLoad()) {
                  workbenchResetPendingRef.current = false;
                }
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
      const leftChat = loadedChatIdRef.current !== undefined || workbenchResetPendingRef.current;

      if (leftChat) {
        workbenchResetPendingRef.current = true;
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
            workbenchResetPendingRef.current = false;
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
  }, [loadHistory, mixedId, useRecordId, requestedRewindId, db, navigate, searchParams]);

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

      const { tree, restoredFiles } = buildSnapshotTree(entries, container.workdir);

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
      downloadBlob(blob, `chat-${new Date().toISOString()}.json`);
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
