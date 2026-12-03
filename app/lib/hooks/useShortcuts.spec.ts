import { act, fireEvent, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { shortcutEventEmitter, useShortcuts } from './useShortcuts';
import { shortcutsStore } from '~/lib/stores/settings';

vi.mock('~/utils/os', () => ({ isMac: false }));

it('honors physical keys and modifiers while leaving ordinary typing in the input (8035a76)', () => {
  const initial = shortcutsStore.get();
  const run = vi.fn();
  const eventReceived = vi.fn();
  const off = shortcutEventEmitter.on('toggleTerminal', eventReceived);
  const input = document.createElement('textarea');
  document.body.appendChild(input);

  const { unmount } = renderHook(useShortcuts);

  try {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z]$/),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (key, matching, ctrlKey, prevent) => {
          run.mockClear();
          eventReceived.mockClear();
          act(() =>
            shortcutsStore.set({
              toggleTheme: { key: 'unused', action: vi.fn() },
              toggleTerminal: { key, action: run, ctrlOrMetaKey: true, isPreventDefault: prevent },
            }),
          );
          input.focus();

          const event = new KeyboardEvent('keydown', {
            key: 'Unidentified',
            code: matching ? `Key${key.toUpperCase()}` : 'Unidentified',
            ctrlKey,
            bubbles: true,
            cancelable: true,
          });
          fireEvent(input, event);

          const fired = matching && ctrlKey;
          expect(run).toHaveBeenCalledTimes(fired ? 1 : 0);
          expect(eventReceived).toHaveBeenCalledTimes(fired ? 1 : 0);
          expect(event.defaultPrevented).toBe(fired && prevent);
        },
      ),
    );
  } finally {
    unmount();
    input.remove();
    off();
    shortcutsStore.set(initial);
  }
});
