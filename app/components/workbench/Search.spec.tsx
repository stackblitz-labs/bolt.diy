import { act, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { Search } from './Search';
import { WORK_DIR } from '~/utils/constants';

const { search, select, scroll } = vi.hoisted(() => ({ search: vi.fn(), select: vi.fn(), scroll: vi.fn() }));
vi.mock('~/lib/runtime/ripgrepClient', () => ({ searchWithRipgrep: search }));
vi.mock('~/lib/stores/workbench', () => ({
  workbenchStore: { files: { get: () => ({}) }, setSelectedFile: select, setCurrentDocumentScrollPosition: scroll },
}));

it('opens a valid zero-based editor line for each selected search match (15a84f2)', async () => {
  const filename = fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/);
  const resultLine = fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: undefined });
  vi.useFakeTimers();

  try {
    await fc.assert(
      fc.asyncProperty(filename, resultLine, async (name, line) => {
        select.mockClear();
        scroll.mockClear();

        const path = `src/${name}.txt`;
        const text = 'search match';
        search.mockResolvedValue({ matches: [{ path, line, text }] });

        const { getByPlaceholderText, getByText, unmount } = render(<Search />);

        try {
          fireEvent.change(getByPlaceholderText('Search'), { target: { value: 'match' } });
          await act(() => vi.runAllTimersAsync());
          fireEvent.click(getByText(text));
          expect(select).toHaveBeenCalledExactlyOnceWith(`${WORK_DIR}/${path}`);
          expect(scroll).toHaveBeenCalledExactlyOnceWith({ line: Math.max(0, (line ?? 1) - 1), column: 0 });
        } finally {
          unmount();
          vi.clearAllTimers();
        }
      }),
      {
        examples: [
          ['empty-line', undefined],
          ['first-line', 1],
          ['last-line', 100],
        ],
        numRuns: 25,
      },
    );
  } finally {
    vi.useRealTimers();
  }
});
