import { fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { useStickToBottom } from './useStickToBottom';

function Transcript() {
  const { escapedFromLock, scrollRef } = useStickToBottom();

  return <div ref={scrollRef} data-escaped={escapedFromLock} style={{ overflow: 'auto' }} />;
}

it('lets the user scroll upward while a transcript has overflow (a0ea69f)', () => {
  const distance = fc.integer({ min: 1, max: 1000 });

  fc.assert(
    fc.property(distance, distance, fc.boolean(), fc.boolean(), (height, distance, up, overflowing) => {
      const { container, unmount } = render(<Transcript />);
      const viewport = container.firstElementChild!;

      try {
        Object.defineProperties(viewport, {
          clientHeight: { value: height },
          scrollHeight: { value: overflowing ? height + distance : height },
        });

        fireEvent.wheel(viewport, { deltaY: up ? -distance : distance });
        expect(viewport.getAttribute('data-escaped')).toBe(String(up && overflowing));
      } finally {
        unmount();
      }
    }),
    { numRuns: 30 },
  );
});
