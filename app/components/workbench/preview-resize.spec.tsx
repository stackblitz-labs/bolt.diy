import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import { ResizeHandle, usePreviewResize } from './preview-resize';

function ResizablePreview() {
  const containerRef = useRef<HTMLDivElement>(null);
  const { widthPercent, startResizing } = usePreviewResize(containerRef, true);

  return (
    <div ref={containerRef}>
      <div data-testid="preview" style={{ width: widthPercent + '%' }}>
        <ResizeHandle side="right" startResizing={startResizing} />
      </div>
    </div>
  );
}

it('keeps the resize handle mounted during drag and releases capture when canceled', () => {
  render(<ResizablePreview />);

  const handle = screen.getByTitle('Drag to resize width');
  const capture = vi.fn();
  const release = vi.fn();
  Object.assign(handle, {
    setPointerCapture: capture,
    hasPointerCapture: () => true,
    releasePointerCapture: release,
  });

  fireEvent.pointerDown(handle, { pointerId: 7, clientX: 0 });
  expect(capture).toHaveBeenCalledWith(7);
  fireEvent.pointerMove(document, { pointerId: 7, clientX: window.innerWidth / 8 });
  expect(screen.getByTestId('preview').style.width).toBe('50%');
  expect(screen.getByTitle('Drag to resize width')).toBe(handle);
  fireEvent.pointerCancel(document, { pointerId: 7 });
  expect(release).toHaveBeenCalledWith(7);
  expect(document.body.style.cursor).toBe('');
});
