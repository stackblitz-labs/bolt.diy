import { act, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { toast } from 'react-toastify';
import { expect, it, vi } from 'vitest';
import ProfileTab from './ProfileTab';
import { profileStore } from '~/lib/stores/profile';

vi.mock('react-toastify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

it('saves profile edits immediately and notifies once per typing burst (70b723d)', () => {
  const names = fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,18}$/), { minLength: 2, maxLength: 10 });
  const previous = profileStore.get();
  vi.useFakeTimers();

  try {
    fc.assert(
      fc.property(names, fc.integer({ min: 1, max: 999 }), (values, pause) => {
        profileStore.set({ ...previous, username: '' });
        vi.mocked(toast.success).mockClear();

        const { container, unmount } = render(<ProfileTab />);

        try {
          const input = container.querySelector<HTMLInputElement>('input[type="text"]')!;

          for (const value of values) {
            fireEvent.change(input, { target: { value } });
            expect(profileStore.get().username).toBe(value);
            expect(toast.success).not.toHaveBeenCalled();
            act(() => vi.advanceTimersByTime(pause));
          }

          expect(toast.success).not.toHaveBeenCalled();
          act(() => vi.advanceTimersByTime(1000 - pause));
          expect(toast.success).toHaveBeenCalledExactlyOnceWith('Username updated');
        } finally {
          unmount();
          vi.clearAllTimers();
        }
      }),
      { numRuns: 25 },
    );
  } finally {
    vi.useRealTimers();
    profileStore.set(previous);
    localStorage.removeItem('bolt_profile');
  }
});
