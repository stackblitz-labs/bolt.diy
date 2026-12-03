import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMessageParser } from './useMessageParser';

const { addArtifact } = vi.hoisted(() => ({ addArtifact: vi.fn() }));

/*
 * `~/lib/stores/workbench` reads `import.meta.hot.data`, which vitest does not
 * provide, so it is replaced with just the callbacks the parser drives.
 */
vi.mock('~/lib/stores/workbench', () => ({
  workbenchStore: {
    showWorkbench: { set: vi.fn() },
    addArtifact,
    updateArtifact: vi.fn(),
    addAction: vi.fn(),
    runAction: vi.fn(),
  },
}));

const artifactText = (id: string, filePath: string) =>
  `<boltArtifact id="${id}" title="${id}" type="bundled">
  <boltAction type="file" filePath="${filePath}">
const value = 1;
  </boltAction>
</boltArtifact>`;

it('keeps parsed state stable when a stream update adds no display text', () => {
  const { result } = renderHook(() => useMessageParser());
  const message = { id: 'unchanged-message', role: 'assistant', content: 'Hello' };

  act(() => result.current.parseMessages([message], true));

  const parsed = result.current.parsedMessages;

  act(() => result.current.parseMessages([message], false));
  expect(result.current.parsedMessages).toBe(parsed);

  act(() => result.current.parseMessages([{ ...message, content: 'Hello world' } as typeof message], false));
  expect(result.current.parsedMessages[0]).toBe('Hello world');
});

describe('useMessageParser.resetParsedMessages', () => {
  beforeEach(() => {
    addArtifact.mockClear();
  });

  it('parses every assistant message in a restored history in order (20e2d49)', () => {
    const { result, unmount } = renderHook(() => useMessageParser());

    try {
      fc.assert(
        fc.property(fc.array(fc.stringMatching(/^[a-zA-Z0-9 ]{1,40}$/), { minLength: 2, maxLength: 12 }), (texts) => {
          const messages = texts.flatMap((content, index) => [
            { id: `user-${index}`, role: 'user', content: `Request ${index}` },
            { id: `assistant-${index}`, role: 'assistant', content },
          ]);

          act(() => {
            result.current.resetParsedMessages();
            result.current.parseMessages(messages, false);
          });

          expect(Object.values(result.current.parsedMessages)).toEqual(messages.map((message) => message.content));
        }),
      );
    } finally {
      unmount();
    }
  });

  it('should clear the rendered output of the chat being left', () => {
    const { result } = renderHook(() => useMessageParser());

    act(() => {
      result.current.parseMessages([{ id: 'a-1', role: 'assistant', content: 'project a' } as any], false);
    });

    expect(result.current.parsedMessages[0]).toBe('project a');

    act(() => {
      result.current.resetParsedMessages();
    });

    expect(result.current.parsedMessages).toEqual({});
  });

  /*
   * The parser only emits each artifact and action once per message id, so
   * without a reset the incoming chat would be parsed into an empty workbench.
   */
  it('should replay the callbacks so a reset workbench is repopulated', () => {
    const { result } = renderHook(() => useMessageParser());

    const message = { id: 'b-1', role: 'assistant', content: artifactText('artifact-b', '/b.ts') } as any;

    act(() => {
      result.current.resetParsedMessages();
      result.current.parseMessages([message], false);
    });

    expect(addArtifact).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.resetParsedMessages();
      result.current.parseMessages([message], false);
    });

    expect(addArtifact).toHaveBeenCalledTimes(2);
  });
});
