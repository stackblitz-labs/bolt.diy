import fc from 'fast-check';
import type { ActionFunctionArgs } from 'react-router';
import { expect, it, vi } from 'vitest';
import { action } from './api.enhancer';
import { extractPropertiesFromMessage } from '~/lib/.server/llm/utils';
import type { AnyMessage } from '~/lib/persistence/messageMigration';

const { streamText } = vi.hoisted(() => ({
  streamText: vi.fn(
    async (_options: { messages: AnyMessage[]; apiKeys: Record<string, string>; options: { system: string } }) => ({
      textStream: 'Enhanced prompt',
    }),
  ),
}));

vi.mock('~/lib/.server/llm/stream-text', () => ({ streamText }));

it('routes enhancement to the selected model with enhancement-only instructions (4ac0af4, 3c28e8a)', async () => {
  const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/);
  const message = fc.stringMatching(/^[a-zA-Z0-9 .!?]{1,80}$/);

  await fc.assert(
    fc.asyncProperty(name, name, message, async (model, provider, message) => {
      streamText.mockClear();

      const request = new Request('http://localhost/api/enhancer', {
        method: 'POST',
        headers: { Cookie: `apiKeys=${encodeURIComponent(JSON.stringify({ [provider]: 'cookie-key' }))}` },
        body: JSON.stringify({ message, model, provider: { name: provider }, apiKeys: { [provider]: 'request-key' } }),
      });

      const response = await action({ request, context: {} } as ActionFunctionArgs);
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toBe('Enhanced prompt');
      expect(streamText).toHaveBeenCalledOnce();

      const [options] = streamText.mock.calls[0];
      const routed = extractPropertiesFromMessage(options.messages[0]);
      expect(routed).toMatchObject({ model, provider });

      const original = routed.content.match(/^<original_prompt>\r?\n([\s\S]*?)^<\/original_prompt>$/m);
      expect(original?.[1].trim()).toBe(message.trim());
      expect(options.apiKeys).toEqual({ [provider]: 'cookie-key' });
      expect(options.options.system).toMatch(/only contain the enhanced prompt text/i);
    }),
  );
});
