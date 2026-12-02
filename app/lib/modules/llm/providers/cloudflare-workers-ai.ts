import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4FinishReason,
  LanguageModelV4FunctionTool,
  LanguageModelV4GenerateResult,
  LanguageModelV4Message,
  LanguageModelV4StreamPart,
  LanguageModelV4Text,
  LanguageModelV4Usage,
} from '@ai-sdk/provider';
import type { LanguageModel } from 'ai';
import { BaseProvider } from '~/lib/modules/llm/base-provider';
import { getEnv } from '~/lib/modules/llm/env';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

const WORKERS_AI_BASE_URL = 'https://api.cloudflare.com/client/v4/accounts';

const CLOUDFLARE_API_TOKEN_ENV = 'CLOUDFLARE_API_TOKEN';
const CLOUDFLARE_ACCOUNT_ID_ENV = 'CLOUDFLARE_ACCOUNT_ID';

const WORKERS_AI_TEXT_GENERATION_TASK = 'Text Generation';
const WORKERS_AI_MODELS_PAGE_SIZE = 100;

/*
 * Workers AI exposes context sizes per model in its catalog. When the API does
 * not return one, fall back to a conservative window instead of assuming 128k.
 */
const DEFAULT_WORKERS_AI_CONTEXT_WINDOW = 32000;

function generateCallId(): string {
  return `cf-${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Cloudflare Workers AI requires both an API token and a Cloudflare account ID.
 *
 * The API token is resolved like any other provider key:
 *   1. Per-request `apiKeys` cookie (set via onboarding / settings)
 *   2. `CLOUDFLARE_API_TOKEN` server/process/manager environment variable
 *
 * The account ID is read from server/process/manager environment only
 * (`CLOUDFLARE_ACCOUNT_ID`), because a token alone is not enough to address an
 * account.
 *
 * See `.env.example` for the expected variable names.
 */
export default class CloudflareWorkersAIProvider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.CloudflareWorkersAI);
  }

  /**
   * Fetch the live Workers AI catalog so the model picker does not drift from
   * the models Cloudflare actually serves. Deprecated and experimental models
   * are excluded.
   */
  async getDynamicModels(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv?: Record<string, string>,
  ): Promise<ModelInfo[]> {
    const { apiKey, accountId } = this._resolveCredentials(apiKeys, settings, serverEnv);

    if (!apiKey || !accountId) {
      return [];
    }

    const searchParams = new URLSearchParams({
      task: WORKERS_AI_TEXT_GENERATION_TASK,
      per_page: String(WORKERS_AI_MODELS_PAGE_SIZE),
      include_deprecated: 'false',
      hide_experimental: 'true',
    });

    const url = `${WORKERS_AI_BASE_URL}/${encodeURIComponent(accountId)}/ai/models/search?${searchParams.toString()}`;

    try {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: this.createTimeoutSignal(),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        console.error(`Cloudflare Workers AI model list request failed (${response.status}): ${body}`);

        return [];
      }

      const json = (await response.json()) as { result?: unknown; success?: boolean };

      if (json.success === false || !Array.isArray(json.result)) {
        return [];
      }

      return json.result
        .map((entry) => mapWorkersAiModel(entry, this.name))
        .filter((model): model is ModelInfo => model !== null);
    } catch (error) {
      console.error('Failed to fetch Cloudflare Workers AI models:', error);

      return [];
    }
  }

  getModelInstance(options: {
    model: string;
    serverEnv: Env;
    apiKeys?: Record<string, string>;
    providerSettings?: Record<string, IProviderSetting>;
  }): LanguageModel {
    const { model, serverEnv, apiKeys, providerSettings } = options;

    const { apiKey, accountId } = this._resolveCredentials(apiKeys, providerSettings?.[this.name], serverEnv as any);

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider. Set ${CLOUDFLARE_API_TOKEN_ENV}.`);
    }

    if (!accountId) {
      throw new Error(`Missing Cloudflare account ID for ${this.name} provider. Set ${CLOUDFLARE_ACCOUNT_ID_ENV}.`);
    }

    return createCloudflareWorkersAIModel({
      model,
      accountId,
      apiKey,
    });
  }

  private _resolveCredentials(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv?: Record<string, string>,
  ): { apiKey?: string; accountId?: string } {
    const { apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: settings,
      serverEnv,
      defaultBaseUrlKey: '',
      defaultApiTokenKey: CLOUDFLARE_API_TOKEN_ENV,
    });

    const accountId =
      serverEnv?.[CLOUDFLARE_ACCOUNT_ID_ENV] ??
      process?.env?.[CLOUDFLARE_ACCOUNT_ID_ENV] ??
      getEnv()?.[CLOUDFLARE_ACCOUNT_ID_ENV];

    return { apiKey, accountId };
  }
}

/**
 * Map a `/ai/models/search` result entry to bolt's ModelInfo shape.
 * The API schema is loosely typed, so read the fields defensively.
 */
function mapWorkersAiModel(entry: unknown, providerName: string): ModelInfo | null {
  if (!entry || typeof entry !== 'object') {
    return null;
  }

  const model = entry as Record<string, any>;

  if (model.deprecated === true || model.experimental === true) {
    return null;
  }

  const nameCandidates = [model.name, model.id, model.model_id].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );

  /*
   * Depending on the API version the full identifier may be `name` or `id`,
   * so prefer whichever value carries the `@cf/` namespace.
   */
  const name = nameCandidates.find((value) => value.startsWith('@cf/')) ?? nameCandidates[0];

  if (!name || !name.startsWith('@cf/')) {
    return null;
  }

  const properties = (model.properties ?? {}) as Record<string, unknown>;

  const contextWindow =
    firstPositiveNumber([
      properties.max_input_tokens,
      properties.max_input_tokens_limit,
      properties.max_context_tokens,
      properties.context_window,
      model.max_input_tokens,
      model.context_window,
    ]) ?? DEFAULT_WORKERS_AI_CONTEXT_WINDOW;

  const maxCompletionTokens = firstPositiveNumber([
    properties.max_output_tokens,
    properties.max_completion_tokens,
    model.max_output_tokens,
  ]);

  return {
    name,
    label: `${name} (${formatContextWindow(contextWindow)})`,
    provider: providerName,
    maxTokenAllowed: contextWindow,
    ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
  };
}

function firstPositiveNumber(values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = typeof value === 'number' ? value : Number(value);

    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }

  return undefined;
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${Math.floor(tokens / 1_000_000)}M context`;
  }

  return `${Math.floor(tokens / 1000)}k context`;
}

interface CloudflareWorkersAIModelParams {
  model: string;
  accountId: string;
  apiKey: string;
}

function createCloudflareWorkersAIModel({ model, accountId, apiKey }: CloudflareWorkersAIModelParams): LanguageModel {
  const url = `${WORKERS_AI_BASE_URL}/${encodeURIComponent(accountId)}/ai/run/${encodeURIComponent(model)}`;

  const commonHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  const fetchOptions = (signal?: AbortSignal): RequestInit => ({
    method: 'POST',
    headers: commonHeaders,
    ...(signal ? { signal } : {}),
  });

  return {
    specificationVersion: 'v4' as const,
    provider: 'CloudflareWorkersAI',
    modelId: model,
    supportedUrls: {},
    async doGenerate(options: LanguageModelV4CallOptions): Promise<LanguageModelV4GenerateResult> {
      const response = await fetch(url, {
        ...fetchOptions(options.abortSignal),
        body: JSON.stringify(buildRequestBody(options, false)),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`Cloudflare Workers AI request failed (${response.status}): ${body}`);
      }

      const json = (await response.json()) as Record<string, any>;

      if (json.success === false) {
        const message = json.errors?.[0]?.message ?? json.message ?? 'Cloudflare Workers AI request failed';
        throw new Error(`Cloudflare Workers AI: ${message}`);
      }

      const result = json.result ?? json;
      const text = extractText(result);
      const usage = buildUsage(result.usage ?? json.usage);
      const finishReason = normalizeFinishReason(result.finish_reason ?? result.finishReason ?? 'stop');

      const content: LanguageModelV4Content[] = text ? [{ type: 'text', text }] : [];

      return {
        content,
        finishReason,
        usage,
        warnings: [],
        request: { url, body: buildRequestBody(options, false) },
        response: { headers: Object.fromEntries(response.headers.entries()) },
      };
    },
    async doStream(options: LanguageModelV4CallOptions): Promise<{
      stream: ReadableStream<LanguageModelV4StreamPart>;
      request?: { url?: string; body?: unknown };
      response?: { headers?: Record<string, string> };
    }> {
      const response = await fetch(url, {
        ...fetchOptions(options.abortSignal),
        body: JSON.stringify(buildRequestBody(options, true)),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`Cloudflare Workers AI request failed (${response.status}): ${body}`);
      }

      const requestInfo = { url, body: buildRequestBody(options, true) };
      const responseHeaders = Object.fromEntries(response.headers.entries());
      const reader = response.body?.getReader();

      if (!reader) {
        throw new Error('Cloudflare Workers AI returned an empty response body');
      }

      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          const textId = generateCallId();

          let finishReason: LanguageModelV4FinishReason = { unified: 'stop', raw: undefined };
          let rawUsage: Record<string, any> | undefined;

          const enqueue = (part: LanguageModelV4StreamPart) => controller.enqueue(part);

          enqueue({ type: 'stream-start', warnings: [] });
          enqueue({ type: 'text-start', id: textId } as LanguageModelV4StreamPart);

          const decoder = new TextDecoder();

          let buffer = '';
          let done = false;

          try {
            while (!done) {
              const { value, done: readDone } = await reader.read();
              done = readDone;

              if (value) {
                buffer += decoder.decode(value, { stream: true });
              }

              let newlineIndex: number;

              while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, newlineIndex).trim();
                buffer = buffer.slice(newlineIndex + 1);
                await processSseLine(line, {
                  enqueueTextDelta: (delta) => {
                    enqueue({ type: 'text-delta', id: textId, delta } as LanguageModelV4StreamPart);
                  },
                  setFinishReason: (reason) => {
                    finishReason = reason;
                  },
                  setUsage: (usage) => {
                    rawUsage = usage;
                  },
                });
              }

              if (done && buffer.trim()) {
                await processSseLine(buffer.trim(), {
                  enqueueTextDelta: (delta) => {
                    enqueue({ type: 'text-delta', id: textId, delta } as LanguageModelV4StreamPart);
                  },
                  setFinishReason: (reason) => {
                    finishReason = reason;
                  },
                  setUsage: (usage) => {
                    rawUsage = usage;
                  },
                });
                buffer = '';
              }
            }
          } finally {
            enqueue({ type: 'text-end', id: textId } as LanguageModelV4StreamPart);
            enqueue({
              type: 'finish',
              usage: buildUsage(rawUsage),
              finishReason,
            } as LanguageModelV4StreamPart);
            controller.close();
          }
        },
        cancel() {
          reader.releaseLock();
        },
      });

      return {
        stream,
        request: requestInfo,
        response: { headers: responseHeaders },
      };
    },
  } as unknown as LanguageModel;
}

function buildRequestBody(options: LanguageModelV4CallOptions, stream: boolean): Record<string, any> {
  const body: Record<string, any> = {
    messages: convertPrompt(options.prompt),
    stream,
  };

  if (options.maxOutputTokens) {
    body.max_tokens = options.maxOutputTokens;
  }

  if (options.temperature !== undefined) {
    body.temperature = options.temperature;
  }

  if (options.topP !== undefined) {
    body.top_p = options.topP;
  }

  if (options.topK !== undefined) {
    body.top_k = options.topK;
  }

  if (options.seed !== undefined) {
    body.seed = options.seed;
  }

  if (options.stopSequences?.length) {
    body.stop = options.stopSequences;
  }

  if (options.tools?.length) {
    body.tools = options.tools
      .filter((tool): tool is LanguageModelV4FunctionTool => tool.type === 'function')
      .map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description ?? '',
          parameters: tool.inputSchema,
        },
      }));
  }

  if (options.toolChoice?.type === 'required') {
    body.tool_choice = 'required';
  } else if (options.toolChoice?.type === 'tool' && 'toolName' in options.toolChoice) {
    body.tool_choice = { type: 'function', name: options.toolChoice.toolName };
  }

  if (options.responseFormat?.type === 'json') {
    body.response_format = { type: 'json_object' };
  }

  return body;
}

function convertPrompt(prompt: LanguageModelV4Message[]): Array<Record<string, any>> {
  return prompt.map((message) => {
    let content = '';

    if (typeof message.content === 'string') {
      content = message.content;
    } else if (Array.isArray(message.content)) {
      content = message.content
        .filter((part): part is LanguageModelV4Text => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
    }

    return {
      role: message.role,
      content,
    };
  });
}

interface SseLineHandlers {
  enqueueTextDelta: (delta: string) => void;
  setFinishReason: (reason: LanguageModelV4FinishReason) => void;
  setUsage: (usage: Record<string, any> | undefined) => void;
}

async function processSseLine(line: string, handlers: SseLineHandlers): Promise<void> {
  if (!line.startsWith('data:')) {
    return;
  }

  const payload = line.slice(5).trim();

  if (!payload || payload === '[DONE]') {
    return;
  }

  let data: Record<string, any>;

  try {
    data = JSON.parse(payload);
  } catch {
    // Ignore malformed SSE events.
    return;
  }

  /*
   * Cloudflare Workers AI streams text deltas under `response`. Fall back to
   * other common shapes (delta / text / OpenAI-style choices) defensively.
   */
  const delta =
    data.response ??
    data.delta ??
    data.text ??
    data.choices?.[0]?.delta?.content ??
    data.choices?.[0]?.message?.content ??
    '';

  if (delta) {
    handlers.enqueueTextDelta(String(delta));
  }

  if (data.usage) {
    handlers.setUsage(data.usage);
  }

  const finishReason = data.finish_reason ?? data.finishReason ?? data.choices?.[0]?.finish_reason;

  if (finishReason) {
    handlers.setFinishReason(normalizeFinishReason(String(finishReason)));
  }
}

function extractText(result: Record<string, any>): string {
  return (
    result.response ??
    result.text ??
    result.content ??
    result.message?.content ??
    result.choices?.[0]?.message?.content ??
    ''
  );
}

function buildUsage(raw?: Record<string, any> | null): LanguageModelV4Usage {
  return {
    inputTokens: {
      total: raw?.input_tokens ?? raw?.prompt_tokens ?? undefined,
      noCache: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: raw?.output_tokens ?? raw?.completion_tokens ?? undefined,
      text: undefined,
      reasoning: undefined,
    },
    raw: raw ?? undefined,
  };
}

function normalizeFinishReason(reason: string): LanguageModelV4FinishReason {
  const normalized = reason.toLowerCase().replace(/[^a-z-]/g, '-');

  let unified: LanguageModelV4FinishReason['unified'] = 'stop';

  switch (normalized) {
    case 'stop':
    case 'end':
      unified = 'stop';
      break;
    case 'length':
    case 'max-tokens':
    case 'max_length':
      unified = 'length';
      break;
    case 'tool-calls':
    case 'tool_calls':
      unified = 'tool-calls';
      break;
    case 'content-filter':
    case 'content_filter':
      unified = 'content-filter';
      break;
    default:
      unified = 'stop';
      break;
  }

  return { unified, raw: reason };
}
