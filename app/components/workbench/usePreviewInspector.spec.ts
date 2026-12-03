import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ElementInfo } from './Inspector';
import { usePreviewInspector } from './usePreviewInspector';

it('ignores other frames and keeps inspector edits and undo in sync with the composer', () => {
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);

  const frame = iframe.contentWindow!;
  const post = vi.spyOn(frame, 'postMessage').mockImplementation(() => undefined);
  const select = vi.fn();

  const original: ElementInfo = {
    tagName: 'h1',
    displayText: 'Title',
    id: '',
    className: '',
    styles: { color: 'red' },
    textContent: 'Title',
    rect: { x: 0, y: 0, width: 100, height: 30, top: 0, left: 0 },
  };

  const { result, unmount } = renderHook(() => usePreviewInspector({ current: iframe }, undefined, select));
  const clickMessage = { type: 'INSPECTOR_CLICK', elementInfo: original };

  try {
    act(() => window.dispatchEvent(new MessageEvent('message', { source: window, data: clickMessage })));
    expect(select).not.toHaveBeenCalled();
    act(() => window.dispatchEvent(new MessageEvent('message', { source: frame, data: clickMessage })));
    act(() => result.current.updateInspectorEdit('color', 'blue'));
    expect(post).toHaveBeenLastCalledWith(
      { type: 'INSPECTOR_EDIT_STYLE', property: 'color', value: 'blue', originalComputedValue: 'red' },
      '*',
    );
    act(() => result.current.updateInspectorEdit('textContent', 'Updated'));
    expect(select).toHaveBeenLastCalledWith(
      expect.objectContaining({
        styles: { color: 'blue' },
        textContent: 'Updated',
        visualEdits: [
          { property: 'color', value: 'blue' },
          { property: 'textContent', value: 'Updated' },
        ],
      }),
    );
    act(() => result.current.undoInspectorEdit());
    expect(result.current.selectedInspectorElement?.textContent).toBe('Title');
    expect(result.current.canUndoInspectorEdit).toBe(true);
    act(() => result.current.resetInspectorEdits());
    expect(select).toHaveBeenLastCalledWith({ ...original, visualEdits: [] });
    expect(result.current.canUndoInspectorEdit).toBe(false);
  } finally {
    unmount();
    iframe.remove();
  }
});
