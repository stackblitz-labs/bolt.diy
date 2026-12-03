import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

type ResizeSide = 'left' | 'right' | null;

export function usePreviewResize(containerRef: RefObject<HTMLDivElement | null>, isDeviceModeOn: boolean) {
  const [widthPercent, setWidthPercent] = useState<number>(37.5);
  const [currentWidth, setCurrentWidth] = useState<number>(0);
  const [isResizing, setIsResizing] = useState(false);

  const resizingState = useRef({
    side: null as ResizeSide,
    startX: 0,
    startWidthPercent: 37.5,
    windowWidth: window.innerWidth,
    pointerId: null as number | null,
  });

  const startResizing = (e: PointerEvent<HTMLDivElement>, side: NonNullable<ResizeSide>) => {
    if (!isDeviceModeOn) {
      return;
    }

    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);

    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'ew-resize';
    setIsResizing(true);

    resizingState.current = {
      side,
      startX: e.clientX,
      startWidthPercent: widthPercent,
      windowWidth: window.innerWidth,
      pointerId: e.pointerId,
    };
  };

  useEffect(() => {
    // Skip if not in device mode
    if (!isDeviceModeOn) {
      return;
    }

    const handlePointerMove = (e: globalThis.PointerEvent) => {
      const state = resizingState.current;

      if (e.pointerId !== state.pointerId) {
        return;
      }

      const dx = e.clientX - state.startX;
      const dxPercent = (dx / state.windowWidth) * 100;

      let newWidthPercent = state.startWidthPercent;

      if (state.side === 'right') {
        newWidthPercent = state.startWidthPercent + dxPercent;
      } else if (state.side === 'left') {
        newWidthPercent = state.startWidthPercent - dxPercent;
      }

      // Limit width percentage between 10% and 90%
      newWidthPercent = Math.max(10, Math.min(newWidthPercent, 90));

      // Force a synchronous update to ensure the UI reflects the change immediately
      setWidthPercent(newWidthPercent);

      // Calculate and update the actual pixel width
      if (containerRef.current) {
        const containerWidth = containerRef.current.clientWidth;
        const newWidth = Math.round((containerWidth * newWidthPercent) / 100);
        setCurrentWidth(newWidth);

        // Apply the width directly to the container for immediate feedback
        const previewContainer = containerRef.current.querySelector('div[style*="width"]');

        if (previewContainer) {
          (previewContainer as HTMLElement).style.width = `${newWidthPercent}%`;
        }
      }
    };

    const finishResize = (pointerId: number) => {
      const handles = document.querySelectorAll<HTMLElement>('.resize-handle-left, .resize-handle-right');

      for (const handle of handles) {
        if (handle.hasPointerCapture?.(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      }

      resizingState.current = { ...resizingState.current, side: null, pointerId: null };
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      setIsResizing(false);
    };

    const handlePointerUp = (event: globalThis.PointerEvent) => {
      const state = resizingState.current;

      if (event.pointerId === state.pointerId) {
        finishResize(event.pointerId);
      }
    };

    // Add event listeners
    document.addEventListener('pointermove', handlePointerMove, { passive: false });
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerUp);

    // Define cleanup function
    function cleanupResizeListeners() {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerUp);

      const { pointerId } = resizingState.current;

      if (pointerId !== null) {
        finishResize(pointerId);
      }
    }

    // Return the cleanup function
    // eslint-disable-next-line consistent-return
    return cleanupResizeListeners;
  }, [containerRef, isDeviceModeOn]);

  useEffect(() => {
    const handleWindowResize = () => {
      // Update the window width in the resizing state
      resizingState.current.windowWidth = window.innerWidth;

      // Update the current width in pixels
      if (containerRef.current && isDeviceModeOn) {
        const containerWidth = containerRef.current.clientWidth;
        setCurrentWidth(Math.round((containerWidth * widthPercent) / 100));
      }
    };

    window.addEventListener('resize', handleWindowResize);

    // Initial calculation of current width
    if (containerRef.current && isDeviceModeOn) {
      const containerWidth = containerRef.current.clientWidth;
      setCurrentWidth(Math.round((containerWidth * widthPercent) / 100));
    }

    return () => {
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [containerRef, isDeviceModeOn, widthPercent]);

  return { widthPercent, currentWidth, isResizing, startResizing };
}

export const ResizeHandle = ({
  side,
  startResizing,
}: {
  side: 'left' | 'right';
  startResizing: (event: PointerEvent<HTMLDivElement>, side: 'left' | 'right') => void;
}) => {
  return (
    <div
      className={`resize-handle-${side}`}
      onPointerDown={(e) => startResizing(e, side)}
      style={{
        position: 'absolute',
        top: 0,
        ...(side === 'left' ? { left: 0, marginLeft: '-7px' } : { right: 0, marginRight: '-7px' }),
        width: '15px',
        height: '100%',
        cursor: 'ew-resize',
        background: 'var(--bolt-elements-background-depth-4, rgba(0,0,0,.3))',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transition: 'background 0.2s',
        userSelect: 'none',
        touchAction: 'none',
        zIndex: 10,
      }}
      onMouseOver={(e) =>
        (e.currentTarget.style.background = 'var(--bolt-elements-background-depth-4, rgba(0,0,0,.3))')
      }
      onMouseOut={(e) =>
        (e.currentTarget.style.background = 'var(--bolt-elements-background-depth-3, rgba(0,0,0,.15))')
      }
      title="Drag to resize width"
    >
      <GripIcon />
    </div>
  );
};

const GripIcon = () => (
  <div
    style={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      height: '100%',
      pointerEvents: 'none',
    }}
  >
    <div
      style={{
        color: 'var(--bolt-elements-textSecondary, rgba(0,0,0,0.5))',
        fontSize: '10px',
        lineHeight: '5px',
        userSelect: 'none',
        marginLeft: '1px',
      }}
    >
      ••• •••
    </div>
  </div>
);
