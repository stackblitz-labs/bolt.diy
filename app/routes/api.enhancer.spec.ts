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
      fullStream: new ReadableStream<unknown>({
        start(controller) {
          controller.enqueue({ type: 'text-delta', text: 'Enhanced prompt' });
          controller.close();
        },
      }),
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

it('preserves provider rate limits in the enhancement stream (6074e37)', async () => {
  const failure = fc.oneof(
    fc.constant({ statusCode: 429, message: 'provider busy' }),
    fc.constant({ statusCode: 503, message: 'rate limit exceeded' }),
    fc.constant({ statusCode: undefined, message: 'Too many requests' }),
    fc.constant({ statusCode: undefined, message: 'provider returned 429' }),
  );

  await fc.assert(
    fc.asyncProperty(failure, async ({ statusCode, message }) => {
      const error = Object.assign(new Error(message), { statusCode });
      streamText.mockResolvedValueOnce({
        textStream: '',
        fullStream: new ReadableStream<unknown>({
          start(controller) {
            controller.enqueue({ type: 'error', error });
            controller.close();
          },
        }),
      });

      const request = new Request('http://localhost/api/enhancer', {
        method: 'POST',
        body: JSON.stringify({ message: 'Improve this prompt', model: 'test', provider: { name: 'test' } }),
      });

      const response = await action({ request, context: {} } as ActionFunctionArgs);
      const stream = await response.text();

      expect(response.status).toBe(200);
      expect(stream).toContain('\u0000bolt-prompt-enhancer-rate-limited\u0000');
    }),
    { numRuns: 12 },
  );
});
