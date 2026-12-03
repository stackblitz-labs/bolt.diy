import { render } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { UserMessage } from './UserMessage';
import { getMessageParts, getMessageText, migrateLegacyMessage } from '~/lib/persistence/messageMigration';

vi.mock('./Markdown', () => ({
  Markdown: ({ children }: { children: string }) => <div data-user-text>{children}</div>,
}));

it('shows every image part in order alongside user text across message formats (1554e2b)', () => {
  const text = fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9 .,!?]{0,49}$/);
  const bytes = fc.uint8Array({ minLength: 1, maxLength: 24 });

  fc.assert(
    fc.property(text, fc.array(bytes, { maxLength: 6 }), fc.boolean(), (text, images, legacy) => {
      const metadata = '[Model: example]\n\n[Provider: Example]\n\n';
      const textPart = { type: 'text', text: metadata + text };

      const attachments = images.map((bytes) => ({
        type: 'file',
        mediaType: 'image/png',
        url: `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`,
      }));
      const message = legacy
        ? migrateLegacyMessage({
            id: 'user',
            role: 'user',
            content: metadata + text,
            parts: [
              textPart,
              ...images.map((bytes) => ({
                type: 'file',
                mimeType: 'image/png',
                data: Buffer.from(bytes).toString('base64'),
              })),
            ],
          })
        : { role: 'user', parts: [textPart, ...attachments] };
      const { container, unmount } = render(
        <UserMessage content={getMessageText(message)} parts={getMessageParts(message)} />,
      );

      try {
        expect(container.querySelector('[data-user-text]')?.textContent).toBe(text);
        expect(Array.from(container.querySelectorAll('img[alt^="Image "]'), (img) => img.getAttribute('src'))).toEqual(
          attachments.map(({ url }) => url),
        );
      } finally {
        unmount();
      }
    }),
    { numRuns: 40 },
  );
});
