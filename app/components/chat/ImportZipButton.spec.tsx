import { fireEvent, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportZipButton } from './ImportZipButton';

const { createZip, toastSuccess } = vi.hoisted(() => ({
  createZip: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('~/utils/zipImport', () => ({ createChatFromZip: createZip }));
vi.mock('react-toastify', () => ({
  toast: {
    loading: vi.fn(),
    dismiss: vi.fn(),
    success: toastSuccess,
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe('ImportZipButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    createZip.mockResolvedValue({
      messages: [],
      skippedBinary: 0,
      skippedIgnored: 0,
      totalFiles: 1,
      hasPackageJson: true,
      hasExpoConfig: false,
    });
  });

  it('queues a follow-up only when the ZIP type and import handler permit it (c982a09, f45ba70)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
          useUppercaseExtension: fc.boolean(),
          hasPackageJson: fc.boolean(),
          hasExpoConfig: fc.boolean(),
          hasHandler: fc.boolean(),
        }),
        async ({ name, useUppercaseExtension, hasPackageJson, hasExpoConfig, hasHandler }) => {
          localStorage.clear();
          toastSuccess.mockClear();
          createZip.mockResolvedValue({
            messages: [],
            skippedBinary: 0,
            skippedIgnored: 0,
            totalFiles: 1,
            hasPackageJson,
            hasExpoConfig,
          });

          let promptAtImport: string | null | undefined;

          const importChat = vi.fn(async () => {
            promptAtImport = localStorage.getItem('bolt_zip_autorun');
          });
          const expectedPrompt = hasExpoConfig
            ? expect.stringContaining('Review the code structure')
            : hasPackageJson
              ? expect.stringContaining('start the development server')
              : null;

          const { container, unmount } = render(<ImportZipButton importChat={hasHandler ? importChat : undefined} />);

          try {
            const file = new File(['zip'], name + (useUppercaseExtension ? '.ZIP' : '.zip'));
            fireEvent.change(container.querySelector('input')!, { target: { files: [file] } });
            await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

            expect(localStorage.getItem('bolt_zip_autorun')).toEqual(hasHandler ? expectedPrompt : null);
            expect(promptAtImport).toEqual(hasHandler ? expectedPrompt : undefined);
            expect(importChat.mock.calls).toEqual(hasHandler ? [[name, []]] : []);
          } finally {
            unmount();
          }
        },
      ),
      { numRuns: 20 },
    );
  });

  it('does not leave an autorun prompt when no chat import handler is available', async () => {
    const { container } = render(<ImportZipButton />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');

    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [new File(['zip'], 'project.zip')] } });

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('ZIP imported successfully'));

    expect(localStorage.getItem('bolt_zip_autorun')).toBeNull();
  });
});
