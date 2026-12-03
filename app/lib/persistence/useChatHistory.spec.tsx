import { act, renderHook, waitFor } from '@testing-library/react';
import type { UIMessage } from 'ai';
import fc from 'fast-check';
import { atom } from 'nanostores';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedMessages, getCachedSnapshot, invalidateChatCache } from './chatCache';
import { createChatWithNextId, getArchivedSnapshot, getMessagesById } from './db';
import { getMessageText } from './messageMigration';

const { resetWorkbench, waitForExecutionQueue, setMessages, setSnapshot, mount, setFiles } = vi.hoisted(() => ({
  resetWorkbench: vi.fn<(_isCurrent: () => boolean) => Promise<void>>(async () => undefined),
  waitForExecutionQueue: vi.fn(async () => undefined),
  setMessages: vi.fn(async () => undefined),
  setSnapshot: vi.fn(async () => undefined),
  mount: vi.fn(async () => undefined),
  setFiles: vi.fn(),
}));

/*
 * `~/lib/stores/workbench` and `~/lib/webcontainer` both read
 * `import.meta.hot.data`, which vitest does not provide. Mocking them keeps the
 * module graph loadable; the workbench is the subject under test here, so its
 * reset is asserted through the spy rather than through its internals.
 */
vi.mock('~/lib/stores/workbench', () => ({
  workbenchStore: {
    resetWorkbench,
    waitForExecutionQueue,
    files: { get: () => ({}), set: setFiles },
    projectGeneration: atom(0),
    firstArtifact: undefined,
  },
}));

vi.mock('~/lib/webcontainer', () => ({
  webcontainer: Promise.resolve({ workdir: '/home/project', mount }),
  webcontainerContext: { loaded: false },
}));

vi.mock('./db', () => ({
  openDatabase: vi.fn(async () => ({})),
  createChatWithNextId: vi.fn(async () => ({ id: '3' })),
  setMessages,
  setSnapshot,
  duplicateChat: vi.fn(async () => 'dupe'),
  createChatFromMessages: vi.fn(async () => 'imported'),
  getArchivedSnapshot: vi.fn(),
  getMessagesById: vi.fn(),
  getMessagesByIdRaw: vi.fn(async () => undefined),
  getMessagesByUrlIdRaw: vi.fn(async () => undefined),
}));

/*
 * Persisted chats, keyed by the route that shows them. The record's own id is
 * what identifies a chat, which is deliberately not the same as the route: a
 * chat that was just created gets a numeric id and is then routed to
 * /chat/<urlId>.
 */
const records: Record<string, { id: string; urlId: string }> = {
  'chat-a': { id: '1', urlId: 'chat-a' },
  'chat-b': { id: '2', urlId: 'chat-b' },
  3: { id: '3', urlId: '3' },
};

vi.mock('./chatCache', () => ({
  getCachedMessages: vi.fn(async (_db: unknown, routeId: string) => {
    const record = records[routeId];

    return {
      id: record?.id ?? routeId,
      urlId: record?.urlId ?? routeId,
      description: routeId,
      messages: [
        { id: `${routeId}-user`, role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        { id: `${routeId}-assistant`, role: 'assistant', parts: [{ type: 'text', text: 'hello' }] },
      ] as UIMessage[],
    };
  }),
  getCachedSnapshot: vi.fn(async () => undefined),
  invalidateChatCache: vi.fn(),
}));

/*
 * The route the hook believes it is on. `searchParams` is memoised per search
 * string so the effect's dependency behaves the way it does under the router.
 */
let routeId: string | undefined = 'chat-a';
let routeSearch = '';

const searchParamsCache = new Map<string, URLSearchParams>();

/*
 * `navigate` is an effect dependency, so it has to keep its identity across
 * renders the way the router's does.
 */
const navigate = vi.fn((to: string, options?: { replace?: boolean }) => {
  if (options?.replace) {
    window.history.replaceState(window.history.state, '', to);
  }
});

const setSearchParams = vi.fn();

vi.mock('react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({ id: routeId }),
  useSearchParams: () => {
    let params = searchParamsCache.get(routeSearch);

    if (!params) {
      params = new URLSearchParams(routeSearch);
      searchParamsCache.set(routeSearch, params);
    }

    return [params, setSearchParams];
  },
}));

async function importHook() {
  return (await import('./useChatHistory')).useChatHistory;
}

describe('useChatHistory chat switching', () => {
  beforeEach(() => {
    resetWorkbench.mockClear();
    waitForExecutionQueue.mockClear();
    setMessages.mockClear();
    setSnapshot.mockClear();
    mount.mockClear();
    setFiles.mockClear();
    vi.mocked(getCachedSnapshot).mockClear();
    navigate.mockClear();
    routeId = 'chat-a';
    routeSearch = '';
    searchParamsCache.clear();
    window.history.replaceState(window.history.state, '', '/');

    /*
     * `openDatabase` bails out when there is no indexedDB, which would send the
     * hook down its "persistence unavailable" path instead of loading a chat.
     */
    vi.stubGlobal('indexedDB', {
      open: () => {
        const request: Record<string, unknown> = {};

        queueMicrotask(() => {
          request.result = {};
          (request.onsuccess as (event: unknown) => void)?.({ target: request });
        });

        return request;
      },
    });
  });

  it('should reset the workbench and the container when another chat is opened', async () => {
    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());

    await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(1));

    routeId = 'chat-b';
    rerender();

    await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.chatChanged).toBe(true));
  });

  it('finishes clearing the workbench on home after a chat switch is canceled mid-reset', async () => {
    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const pausedReset = Promise.withResolvers<void>();

    const clearFiles = vi.fn();

    const resetIfCurrent = (isCurrent: () => boolean) => {
      if (isCurrent()) {
        clearFiles();
      }
    };

    resetWorkbench
      .mockImplementationOnce(async (isCurrent: () => boolean) => {
        await pausedReset.promise;
        resetIfCurrent(isCurrent);
      })
      .mockImplementationOnce(async (isCurrent: () => boolean) => resetIfCurrent(isCurrent));

    try {
      routeId = 'chat-b';
      rerender();
      await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(2));

      routeId = undefined;
      rerender();
    } finally {
      pausedReset.resolve();
    }

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).toHaveBeenCalledTimes(3);
    expect(clearFiles).toHaveBeenCalledOnce();
    expect(result.current.initialMessages).toEqual([]);
  });

  it('loads a snapshot by the persisted chat ID when the route uses a URL ID', async () => {
    const useChatHistory = await importHook();

    renderHook(() => useChatHistory());

    await waitFor(() => expect(getCachedSnapshot).toHaveBeenCalledWith({}, '1'));
  });

  it('can open the record behind a colliding public URL without changing the pathname', async () => {
    routeId = 'chat-a';
    vi.mocked(getMessagesById).mockResolvedValueOnce({
      id: 'chat-a',
      timestamp: 'now',
      messages: [{ id: 'legacy', role: 'user', parts: [{ type: 'text', text: 'legacy record' }] }],
    });

    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.initialMessages[0]?.id).toBe('chat-a-user'));

    routeSearch = 'by=record';
    rerender();

    await waitFor(() => expect(result.current.initialMessages[0]?.id).toBe('legacy'));
    expect(getMessagesById).toHaveBeenCalledWith({}, 'chat-a');
    expect(getCachedSnapshot).toHaveBeenCalledWith({}, 'chat-a');
  });

  it('loads exactly the saved history through the message selected by rewind (fdc80a1)', async () => {
    const useChatHistory = await importHook();

    await fc.assert(
      fc.asyncProperty(fc.array(fc.string(), { minLength: 2, maxLength: 10 }), fc.nat(30), async (texts, point) => {
        const messages: UIMessage[] = texts.map((text, index) => ({
          id: `m-${index}`,
          role: index % 2 === 0 ? 'user' : 'assistant',
          parts: [{ type: 'text', text }],
        }));

        const index = point % messages.length;
        routeId = 'chat-a';
        routeSearch = `rewindTo=${messages[index].id}`;
        vi.mocked(getCachedMessages).mockResolvedValueOnce({
          id: records['chat-a'].id,
          urlId: 'chat-a',
          description: 'Saved chat',
          timestamp: new Date(0).toISOString(),
          messages,
        });

        const { result, unmount } = renderHook(() => useChatHistory());

        try {
          await waitFor(() => expect(result.current.ready).toBe(true));
          expect(result.current.initialMessages).toEqual(messages.slice(0, index + 1));
        } finally {
          unmount();
        }
      }),
      { examples: [[['first', 'second'], 0]], numRuns: 12 },
    );
  });

  it('clears the current workbench before mounting the saved files for a rewind in the same chat', async () => {
    const messages: UIMessage[] = [
      { id: 'user', role: 'user', parts: [] },
      { id: 'earlier', role: 'assistant', parts: [] },
      { id: 'later', role: 'assistant', parts: [] },
    ];

    const storedChat = { ...records['chat-a'], timestamp: 'now', messages };

    const earlier = {
      chatIndex: 'earlier',
      files: { '/home/project/version.txt': { type: 'file' as const, content: 'earlier', isBinary: false } },
    };

    const later = { chatIndex: 'later', files: {} };
    vi.mocked(getCachedMessages).mockResolvedValueOnce(storedChat).mockResolvedValueOnce(storedChat);
    vi.mocked(getCachedSnapshot).mockResolvedValueOnce(later).mockResolvedValueOnce(later);
    vi.mocked(getArchivedSnapshot).mockResolvedValueOnce(earlier);

    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    routeSearch = 'rewindTo=earlier';
    rerender();

    await waitFor(() => expect(result.current.archivedMessages).toEqual(messages.slice(0, 2)));
    expect(getArchivedSnapshot).toHaveBeenCalledWith({}, '1', messages.slice(0, 2));
    expect(result.current.chatChanged).toBe(true);
    expect(resetWorkbench).toHaveBeenCalledTimes(2);
    expect(mount).toHaveBeenCalledWith({ 'version.txt': { file: { contents: 'earlier' } } });
    expect(resetWorkbench.mock.invocationCallOrder[1]).toBeLessThan(mount.mock.invocationCallOrder[0]);
  });

  it('restores snapshot files and detects install and startup commands once per chat opening', async () => {
    const manifest = JSON.stringify({ scripts: { dev: 'vite' } });

    const files = {
      '/home/project/package.json': { type: 'file' as const, content: manifest, isBinary: false },
      '/home/project/assets/icon.bin': { type: 'file' as const, content: 'AAE=', isBinary: true },
    };

    const snapshot = { chatIndex: 'chat-a-assistant', files };
    vi.mocked(getCachedSnapshot).mockResolvedValueOnce(snapshot).mockResolvedValueOnce(snapshot);

    const useChatHistory = await importHook();
    const { result, rerender } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(mount).toHaveBeenCalledOnce();
    expect(mount).toHaveBeenCalledWith({
      'package.json': { file: { contents: manifest } },
      assets: { directory: { 'icon.bin': { file: { contents: new Uint8Array([0, 1]) } } } },
    });
    expect(setFiles).toHaveBeenCalledWith(files);
    expect(result.current.restoredProject).toMatchObject({
      setupCommand: 'npm install --no-audit --no-fund',
      startCommand: 'npm run dev',
    });
    expect(getMessageText(result.current.initialMessages[1])).toBe('Bolt restored this chat from a snapshot.');

    routeSearch = 'prompt=hello';
    rerender();
    await waitFor(() => expect(result.current.restoredProject).toBeUndefined());
    expect(mount).toHaveBeenCalledOnce();
  });

  it('should not reset the workbench when only the query string changes', async () => {
    const useChatHistory = await importHook();
    const { rerender } = renderHook(() => useChatHistory());

    await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(1));

    /*
     * A `?prompt=` navigation re-runs the effect for the same chat. Wiping the
     * workbench there would delete the project the chat is still on.
     */
    routeSearch = 'prompt=make%20a%20todo%20app';
    rerender();

    await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(1));
  });

  it('should reset the workbench and the container when leaving a chat for a fresh one', async () => {
    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());

    await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(1));

    routeId = undefined;
    rerender();

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).toHaveBeenCalledTimes(2);

    /*
     * The outgoing chat's parsed output has to go with it, otherwise the next
     * chat's messages are appended to it by index.
     */
    await waitFor(() => expect(result.current.chatChanged).toBe(true));
  });

  it('should not reset again while already on a fresh chat', async () => {
    const useChatHistory = await importHook();

    routeId = undefined;

    const { rerender, result } = renderHook(() => useChatHistory());

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).not.toHaveBeenCalled();

    routeSearch = 'prompt=make%20a%20todo%20app';
    rerender();

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).not.toHaveBeenCalled();
    expect(result.current.chatChanged).toBe(false);
  });

  /*
   * Persisting the first exchange of a new chat moves it to /chat/<id>, which the
   * router picks up. The live chat already owns the in-flight response, so its
   * route handoff must not reload or replace its messages.
   */
  it('should not reset when the route catches up with the chat just persisted', async () => {
    const useChatHistory = await importHook();

    routeId = undefined;

    const { rerender, result } = renderHook(() => useChatHistory());

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.storeMessageHistory([
        { id: 'new-1', role: 'assistant', content: 'built', parts: [{ type: 'text', text: 'built' }] } as any,
      ]);
    });

    expect(window.location.pathname).toBe('/chat/3');
    expect(navigate).toHaveBeenCalledWith('/chat/3', { replace: true });

    // The router re-renders now that it can see the new path.
    routeId = '3';
    rerender();

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).not.toHaveBeenCalled();
    expect(result.current.chatChanged).toBe(false);
    expect(result.current.initialMessages).toEqual([]);
  });

  it('does not let an extra export consumer reset the live home chat at its persisted route handoff', async () => {
    const useChatHistory = await importHook();
    routeId = undefined;

    const { rerender, result } = renderHook(() => {
      const chat = useChatHistory();
      const sidebar = useChatHistory({ loadHistory: false });

      return { chat, sidebar };
    });
    await waitFor(() => expect(result.current.chat.ready).toBe(true));

    const messages = [
      { id: 'live-home-chat', role: 'assistant', parts: [{ type: 'text', text: 'building' }] } as UIMessage,
    ];
    await act(async () => {
      await result.current.chat.storeMessageHistory(messages, true);
    });

    routeSearch = 'view=preview';
    rerender();
    await waitFor(() => expect(result.current.chat.ready).toBe(true));
    expect(resetWorkbench).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.chat.storeMessageHistory(messages, false);
    });

    routeId = '3';
    rerender();
    await waitFor(() => expect(result.current.chat.ready).toBe(true));

    expect(resetWorkbench).not.toHaveBeenCalled();
    expect(result.current.chat.chatChanged).toBe(false);
    expect(result.current.chat.initialMessages).toEqual([]);
    expect(result.current.sidebar.initialMessages).toEqual([]);
  });

  it('loads and resets a selected chat only once when an export consumer is also mounted', async () => {
    const useChatHistory = await importHook();

    const { result } = renderHook(() => {
      const chat = useChatHistory();
      useChatHistory({ loadHistory: false });

      return chat;
    });

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).toHaveBeenCalledTimes(1);
    expect(result.current.initialMessages[0].id).toBe('chat-a-user');
  });

  it('should defer the new chat route handoff until the initial response finishes', async () => {
    const useChatHistory = await importHook();
    routeId = undefined;

    const { result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => {
      await result.current.storeMessageHistory(
        [
          {
            id: 'streaming',
            role: 'assistant',
            content: 'building',
            parts: [{ type: 'text', text: 'building' }],
          } as any,
        ],
        true,
      );
    });

    expect(setSnapshot).not.toHaveBeenCalled();

    expect(navigate).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/');

    await act(async () => {
      await result.current.storeMessageHistory(
        [
          {
            id: 'complete',
            role: 'assistant',
            content: 'finished',
            parts: [{ type: 'text', text: 'finished' }],
          } as any,
        ],
        false,
      );
    });

    expect(waitForExecutionQueue).toHaveBeenCalled();
    expect(setSnapshot).toHaveBeenCalledWith({}, '3', expect.objectContaining({ chatIndex: 'complete' }));
    expect(vi.mocked(invalidateChatCache).mock.invocationCallOrder.at(-1)).toBeGreaterThan(
      setSnapshot.mock.invocationCallOrder.at(-1)!,
    );
    expect(navigate).toHaveBeenCalledWith('/chat/3', { replace: true });
    expect(window.location.pathname).toBe('/chat/3');
  });

  it('preserves the assigned URL when a queued save still uses the initial render callback', async () => {
    const useChatHistory = await importHook();
    routeId = undefined;
    vi.mocked(createChatWithNextId).mockResolvedValueOnce({ id: '3', urlId: 'project-2' });

    const { result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const save = result.current.storeMessageHistory;

    const messages: UIMessage[] = [
      {
        id: 'opening-prompt',
        role: 'user',
        parts: [{ type: 'text', text: '[Model: example]\n\n[Provider: example]\n\nCreate a project' }],
      },
    ];

    await act(async () => {
      await save(messages, true);
      await save(messages, false);
    });

    expect(setMessages).toHaveBeenCalledWith({}, '3', messages, 'project-2', 'Create a project', undefined, undefined);
    expect(navigate).toHaveBeenCalledWith('/chat/project-2', { replace: true });
  });

  it('preserves an incoming generation when the home query changes before its route handoff', async () => {
    const useChatHistory = await importHook();
    routeId = undefined;

    const { rerender, result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const messages = [
      { id: 'live-response', role: 'assistant', parts: [{ type: 'text', text: 'building' }] } as UIMessage,
    ];

    await act(async () => {
      await result.current.storeMessageHistory(messages, true);
    });

    routeSearch = 'view=preview';
    window.history.replaceState(window.history.state, '', '/?view=preview');
    rerender();

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).not.toHaveBeenCalled();
    expect(result.current.chatChanged).toBe(false);
    expect(result.current.initialMessages).toEqual([]);

    await act(async () => {
      await result.current.storeMessageHistory(messages, false);
    });
    expect(navigate).toHaveBeenCalledWith('/chat/3?view=preview', { replace: true });
  });

  it('skips a stale chat reset queued behind an earlier filesystem transition', async () => {
    const useChatHistory = await importHook();

    let finishReset!: () => void;

    const resetting = new Promise<void>((resolve) => {
      finishReset = resolve;
    });
    resetWorkbench.mockImplementationOnce(() => resetting);

    const { rerender, result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(resetWorkbench).toHaveBeenCalledTimes(1));

    routeId = 'chat-b';
    rerender();
    await waitFor(() => expect(getCachedSnapshot).toHaveBeenCalledWith({}, '2'));

    routeId = '3';
    rerender();
    await waitFor(() => expect(getCachedSnapshot).toHaveBeenCalledWith({}, '3'));

    await act(async () => {
      finishReset();
    });

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(resetWorkbench).toHaveBeenCalledTimes(2);
    expect(result.current.initialMessages[0].id).toBe('3-user');
  });

  it('should drop queued saves from a chat as soon as the route changes', async () => {
    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());

    await waitFor(() => expect(result.current.ready).toBe(true));

    let releaseFirstSave: () => void = () => undefined;

    const firstSaveGate = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    setMessages.mockImplementationOnce(async () => {
      await firstSaveGate;
      return undefined;
    });

    const firstSave = result.current.storeMessageHistory([
      {
        id: 'chat-a-first',
        role: 'assistant',
        content: 'first',
        parts: [{ type: 'text', text: 'first' }],
      } as any,
    ]);

    await waitFor(() => expect(setMessages).toHaveBeenCalledTimes(1));

    const queuedSave = result.current.storeMessageHistory([
      {
        id: 'chat-a-queued',
        role: 'assistant',
        content: 'queued',
        parts: [{ type: 'text', text: 'queued' }],
      } as any,
    ]);

    routeId = 'chat-b';
    rerender();

    await act(async () => {
      releaseFirstSave();
      await Promise.all([firstSave, queuedSave]);
    });

    expect(setMessages).toHaveBeenCalledTimes(1);
    expect(setSnapshot).not.toHaveBeenCalled();
  });

  it('discards every queued save from an outgoing chat when switching with a write in flight (8c53804, 90d1912)', async () => {
    const useChatHistory = await importHook();

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('chat-b', '3'),
        fc.array(fc.string(), { minLength: 1, maxLength: 8 }),
        async (destination, queuedReplies) => {
          routeId = 'chat-a';
          setMessages.mockClear();
          setSnapshot.mockClear();

          const { rerender, result, unmount } = renderHook(() => useChatHistory());

          let releaseWrite!: () => void;

          const gate = new Promise<void>((resolve) => {
            releaseWrite = resolve;
          });
          const reply = (index: number, text: string): UIMessage[] => [
            { id: `chat-a-reply-${index}`, role: 'assistant', parts: [{ type: 'text', text }] },
          ];

          const writes: Promise<unknown>[] = [];

          try {
            await waitFor(() => expect(result.current.ready).toBe(true));
            setMessages.mockImplementationOnce(async () => {
              await gate;
              return undefined;
            });

            writes.push(result.current.storeMessageHistory(reply(0, 'in flight')));
            await waitFor(() => expect(setMessages).toHaveBeenCalledTimes(1));

            for (const [index, text] of queuedReplies.entries()) {
              writes.push(result.current.storeMessageHistory(reply(index + 1, text)));
            }

            routeId = destination;
            rerender();

            await act(async () => {
              releaseWrite();
              await Promise.all(writes);
            });
            await waitFor(() => expect(result.current.initialMessages[0]?.id).toBe(`${destination}-user`));

            expect(setMessages).toHaveBeenCalledTimes(1);
            expect(setSnapshot).not.toHaveBeenCalled();
          } finally {
            releaseWrite();
            await Promise.allSettled(writes);
            unmount();
          }
        },
      ),
      { numRuns: 12 },
    );
  });

  it('checkpoints streaming history and immediately saves the finished response', async () => {
    const useChatHistory = await importHook();
    const { result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const messages = (text: string): UIMessage[] => [
      { id: 'streamed-reply', role: 'assistant', parts: [{ type: 'text', text }] },
    ];

    vi.useFakeTimers();

    try {
      await act(async () => {
        const saves: Promise<void>[] = [];

        for (let sample = 0; sample < 100; sample++) {
          saves.push(result.current.storeMessageHistory(messages(`Sample ${sample}`), true));
          await vi.advanceTimersByTimeAsync(50);
        }

        await result.current.storeMessageHistory(messages('Complete'));
        await Promise.all(saves);
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(setMessages).toHaveBeenCalledTimes(8);
      expect(setMessages).toHaveBeenLastCalledWith(
        {},
        '1',
        messages('Complete'),
        'chat-a',
        'chat-a',
        undefined,
        undefined,
      );
      expect(setSnapshot).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('discards a delayed checkpoint and samples from the outgoing route', async () => {
    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const messages: UIMessage[] = [
      { id: 'reply', role: 'assistant', parts: [{ type: 'text', text: 'Partial reply' }] },
    ];

    const saveOutgoing = result.current.storeMessageHistory;

    vi.useFakeTimers();

    try {
      await act(async () => {
        await saveOutgoing(messages, true);
      });

      const delayedSave = saveOutgoing(messages, true);
      routeId = 'chat-b';
      rerender();

      await act(async () => {
        await delayedSave;
        await saveOutgoing(messages);
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(setMessages).toHaveBeenCalledTimes(1);
      expect(setSnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('should clear the previous chat switch when a fresh chat is persisted', async () => {
    const useChatHistory = await importHook();
    const { rerender, result } = renderHook(() => useChatHistory());

    await waitFor(() => expect(result.current.ready).toBe(true));

    routeId = undefined;
    rerender();
    await waitFor(() => expect(result.current.chatChanged).toBe(true));

    await act(async () => {
      await result.current.storeMessageHistory([
        {
          id: 'new-after-switch',
          role: 'assistant',
          content: 'building',
          parts: [{ type: 'text', text: 'building' }],
        } as any,
      ]);
    });

    routeId = '3';
    rerender();

    await waitFor(() => {
      expect(result.current.ready).toBe(true);
      expect(result.current.chatChanged).toBe(false);
    });
    expect(result.current.chatChanged).toBe(false);
    expect(result.current.initialMessages).toEqual([]);
  });
});
