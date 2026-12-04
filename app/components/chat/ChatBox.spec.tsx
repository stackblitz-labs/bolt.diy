import { createEvent, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { ChatBox } from './ChatBox';

vi.mock('remix-utils/client-only', () => ({ ClientOnly: () => null }));
vi.mock('./AttachmentMenu', () => ({ AttachmentMenu: () => null }));
vi.mock('./TerminalContextAttachments', () => ({ TerminalContextAttachments: () => null }));
vi.mock('./ToolAccessMenu', () => ({ ToolAccessMenu: () => null }));
vi.mock('./SupabaseConnection', () => ({ SupabaseConnection: () => null }));
vi.mock('~/lib/stores/workbench', () => ({ workbenchStore: {} }));

const noop = () => undefined;

const props: ComponentProps<typeof ChatBox> = {
  isModelSettingsCollapsed: true,
  setIsModelSettingsCollapsed: noop,
  provider: undefined,
  providerList: [],
  modelList: [],
  apiKeys: {},
  isModelLoading: undefined,
  onApiKeysChange: noop,
  uploadedFiles: [],
  imageDataList: [],
  textareaRef: undefined,
  input: 'Example',
  handleInputChange: noop,
  handlePaste: noop,
  TEXTAREA_MIN_HEIGHT: 30,
  TEXTAREA_MAX_HEIGHT: 120,
  isStreaming: false,
  handleSendMessage: noop,
  isListening: false,
  startListening: noop,
  stopListening: noop,
  chatStarted: true,
  qrModalOpen: false,
  setQrModalOpen: noop,
  handleFileUpload: noop,
};

it('keeps IME and newline keystrokes in the composer during idle and streaming states (b0ca49d)', () => {
  const send = vi.fn();
  const stop = vi.fn();
  const { container, rerender, unmount } = render(<ChatBox {...props} handleSendMessage={send} handleStop={stop} />);

  try {
    fc.assert(
      fc.property(
        fc.constantFrom('Enter', 'Escape', 'a'),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (key, shiftKey, isComposing, isStreaming) => {
          send.mockClear();
          stop.mockClear();
          rerender(<ChatBox {...props} isStreaming={isStreaming} handleSendMessage={send} handleStop={stop} />);

          const input = container.querySelector('textarea')!;
          const event = createEvent.keyDown(input, { key, shiftKey, isComposing, cancelable: true });
          fireEvent(input, event);

          const shouldAct = key === 'Enter' && !shiftKey && !isComposing;
          expect(send).toHaveBeenCalledTimes(shouldAct && !isStreaming ? 1 : 0);
          expect(stop).toHaveBeenCalledTimes(shouldAct && isStreaming ? 1 : 0);
          expect(event.defaultPrevented).toBe(shouldAct);
        },
      ),
      {
        examples: [
          ['Enter', false, true, true],
          ['Enter', false, true, false],
          ['Enter', false, false, false],
        ],
      },
    );
  } finally {
    unmount();
  }
});

it('uses the send control to cancel prompt enhancement and never sends during it (799a6a0)', () => {
  const send = vi.fn();
  const stop = vi.fn();
  const { container, rerender, unmount } = render(<ChatBox {...props} handleSendMessage={send} handleStop={stop} />);

  try {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (isStreaming, enhancingPrompt) => {
        send.mockClear();
        stop.mockClear();
        rerender(
          <ChatBox
            {...props}
            isStreaming={isStreaming}
            enhancingPrompt={enhancingPrompt}
            handleSendMessage={send}
            handleStop={stop}
          />,
        );

        const input = container.querySelector('textarea')!;
        fireEvent.keyDown(input, { key: 'Enter', cancelable: true });

        const canceling = isStreaming || enhancingPrompt;
        expect(send).toHaveBeenCalledTimes(canceling ? 0 : 1);
        expect(stop).toHaveBeenCalledTimes(canceling ? 1 : 0);
      }),
    );
  } finally {
    unmount();
  }
});
