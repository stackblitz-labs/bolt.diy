import type { LanguageModelV4 } from '@ai-sdk/provider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CloudflareWorkersAIProvider from './cloudflare-workers-ai';
import { LLMManager } from '~/lib/modules/llm/manager';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/*
 * Temporarily replace process.env so the credential-resolution tests are
 * hermetic regardless of environment variables set in the shell.
 */
async function withEnv(vars: Record<string, string>, fn: () => void | Promise<void>) {
  const originalEnv = process.env;

  Object.defineProperty(process, 'env', { value: vars });

  try {
    await fn();
  } finally {
    Object.defineProperty(process, 'env', { value: originalEnv });
  }
}

function stubFetch(response: Response) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
}

describe('CloudflareWorkersAI provider', () => {
  it('registers with the correct metadata', () => {
    const provider = new CloudflareWorkersAIProvider();

    expect(provider.name).toBe('CloudflareWorkersAI');
    expect(provider.config.apiTokenKey).toBe('CLOUDFLARE_API_TOKEN');
    expect(provider.staticModels.length).toBeGreaterThan(0);
    expect(provider.getApiKeyLink).toContain('cloudflare.com');
    expect(typeof provider.getDynamicModels).toBe('function');
  });

  it('fetches the live text-generation catalog and maps context windows', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        success: true,
        result: [
          {
            name: '@cf/meta/llama-3.2-3b-instruct',
            properties: { max_input_tokens: 80000, max_output_tokens: 2048 },
          },
          {
            name: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
            properties: { max_input_tokens: 24000 },
          },
          {
            id: '@cf/meta/llama-3.2-1b-instruct',
            properties: { max_input_tokens: 60000 },
          },
          { name: '@cf/meta/llama-3.1-8b-instruct-fp8', deprecated: true },
          { name: '@cf/cloudflare/clairic', experimental: true },
          { name: 'not-a-workers-ai-model' },
        ],
      }),
    );

    vi.stubGlobal('fetch', fetchMock);

    const models = await new CloudflareWorkersAIProvider().getDynamicModels(undefined, undefined, {
      CLOUDFLARE_API_TOKEN: 'test-token',
      CLOUDFLARE_ACCOUNT_ID: 'test-account',
    });

    expect(models).toHaveLength(3);
    expect(models[0]).toMatchObject({
      name: '@cf/meta/llama-3.2-3b-instruct',
      provider: 'CloudflareWorkersAI',
      maxTokenAllowed: 80000,
      maxCompletionTokens: 2048,
    });
    expect(models[1]).toMatchObject({
      name: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      maxTokenAllowed: 24000,
    });
    expect(models[2]).toMatchObject({
      name: '@cf/meta/llama-3.2-1b-instruct',
      maxTokenAllowed: 60000,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [requestedUrl, requestInit] = fetchMock.mock.calls[0];

    expect(requestedUrl).toContain('/accounts/test-account/ai/models/search?');
    expect(requestedUrl).toContain('task=Text+Generation');
    expect(requestedUrl).toContain('include_deprecated=false');
    expect(requestedUrl).toContain('hide_experimental=true');
    expect(requestInit.headers).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('returns no dynamic models without credentials', async () => {
    await withEnv({}, async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const models = await new CloudflareWorkersAIProvider().getDynamicModels(undefined, undefined, {});

      expect(models).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('returns no dynamic models when the catalog request fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    stubFetch(Response.json({ success: false, errors: [{ message: 'Forbidden' }] }, { status: 403 }));

    const models = await new CloudflareWorkersAIProvider().getDynamicModels(undefined, undefined, {
      CLOUDFLARE_API_TOKEN: 'test-token',
      CLOUDFLARE_ACCOUNT_ID: 'test-account',
    });

    expect(models).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it('throws when no API key is configured', async () => {
    await withEnv({}, () => {
      LLMManager.getInstance({});

      const provider = LLMManager.getInstance().getProvider('CloudflareWorkersAI');

      expect(() =>
        provider?.getModelInstance({ model: '@cf/meta/llama-3.1-8b-instruct', serverEnv: {} as any }),
      ).toThrow(/Missing API key/);
    });
  });

  it('throws when no account ID is configured', async () => {
    await withEnv({ CLOUDFLARE_API_TOKEN: 'test-token' }, () => {
      LLMManager.getInstance({ CLOUDFLARE_API_TOKEN: 'test-token' });

      const provider = LLMManager.getInstance().getProvider('CloudflareWorkersAI');

      expect(() =>
        provider?.getModelInstance({ model: '@cf/meta/llama-3.1-8b-instruct', serverEnv: {} as any }),
      ).toThrow(/Missing Cloudflare account ID/);
    });
  });

  it('creates a v4 language model when credentials are configured', () => {
    LLMManager.getInstance({
      CLOUDFLARE_API_TOKEN: 'test-token',
      CLOUDFLARE_ACCOUNT_ID: 'test-account',
    });

    const provider = LLMManager.getInstance().getProvider('CloudflareWorkersAI');

    const model = provider?.getModelInstance({
      model: '@cf/meta/llama-3.1-8b-instruct',
      serverEnv: {} as any,
    }) as LanguageModelV4 | undefined;

    expect(model?.specificationVersion).toBe('v4');
    expect(model?.provider).toBe('CloudflareWorkersAI');
    expect(model?.modelId).toBe('@cf/meta/llama-3.1-8b-instruct');
    expect(typeof model?.doGenerate).toBe('function');
    expect(typeof model?.doStream).toBe('function');
  });

  it('doGenerate returns text from a Workers AI response', async () => {
    stubFetch(
      Response.json({
        success: true,
        result: { response: 'Hello from Workers AI', usage: { input_tokens: 7, output_tokens: 4 } },
      }),
    );

    LLMManager.getInstance({
      CLOUDFLARE_API_TOKEN: 'test-token',
      CLOUDFLARE_ACCOUNT_ID: 'test-account',
    });

    const provider = LLMManager.getInstance().getProvider('CloudflareWorkersAI');

    const model = provider?.getModelInstance({
      model: '@cf/meta/llama-3.1-8b-instruct',
      serverEnv: {} as any,
    }) as LanguageModelV4 | undefined;

    const result = await model!.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    } as any);

    expect(result.content).toHaveLength(1);

    if (result.content[0].type === 'text') {
      expect(result.content[0].text).toBe('Hello from Workers AI');
    }

    expect(result.finishReason).toEqual({ unified: 'stop', raw: 'stop' });
    expect(result.usage.inputTokens.total).toBe(7);
    expect(result.usage.outputTokens.total).toBe(4);
  });

  it('doGenerate surfaces non-2xx responses as errors', async () => {
    stubFetch(Response.json({ success: false, errors: [{ message: 'Invalid API token' }] }, { status: 401 }));

    LLMManager.getInstance({
      CLOUDFLARE_API_TOKEN: 'bad-token',
      CLOUDFLARE_ACCOUNT_ID: 'test-account',
    });

    const provider = LLMManager.getInstance().getProvider('CloudflareWorkersAI');

    const model = provider?.getModelInstance({
      model: '@cf/meta/llama-3.1-8b-instruct',
      serverEnv: {} as any,
    }) as LanguageModelV4 | undefined;

    await expect(
      model!.doGenerate({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }] } as any),
    ).rejects.toThrow(/Invalid API token/);
  });

  it('doStream emits text deltas and a finish part', async () => {
    const body = 'data: {"response":"Hello "}\ndata: {"response":"world"}\ndata: [DONE]\n';

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    });
    stubFetch(new Response(stream));

    LLMManager.getInstance({
      CLOUDFLARE_API_TOKEN: 'test-token',
      CLOUDFLARE_ACCOUNT_ID: 'test-account',
    });

    const provider = LLMManager.getInstance().getProvider('CloudflareWorkersAI');

    const model = provider?.getModelInstance({
      model: '@cf/meta/llama-3.1-8b-instruct',
      serverEnv: {} as any,
    }) as LanguageModelV4 | undefined;

    const { stream: partsStream } = await model!.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    } as any);

    const reader = partsStream.getReader();
    const parts: any[] = [];

    while (true) {
      const { value, done } = await reader.read();

      if (done) {
        break;
      }

      parts.push(value);
    }

    const deltas = parts.filter((part) => part.type === 'text-delta').map((part) => part.delta);
    expect(deltas.join('')).toBe('Hello world');
    expect(parts.some((part) => part.type === 'stream-start')).toBe(true);
    expect(parts.some((part) => part.type === 'text-end')).toBe(true);
    expect(parts.some((part) => part.type === 'finish')).toBe(true);
  });
});
