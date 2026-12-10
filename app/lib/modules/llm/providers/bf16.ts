import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { BaseProvider } from '~/lib/modules/llm/base-provider';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

const DEFAULT_BASE_URL = 'https://api.bf16.ai/v1';

export default class BF16Provider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.BF16);
  }

  async getDynamicModels(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv?: Record<string, string>,
  ): Promise<ModelInfo[]> {
    const { baseUrl, apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: settings,
      serverEnv: serverEnv as any,
      defaultBaseUrlKey: 'BF16_API_BASE_URL',
      defaultApiTokenKey: 'BF16_API_KEY',
    });

    const resolvedBaseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');

    try {
      const headers: Record<string, string> = {};

      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const response = await fetch(`${resolvedBaseUrl}/models`, {
        headers,
        signal: this.createTimeoutSignal(5000),
      });

      if (!response.ok) {
        console.error(`BF16 API error: ${response.status} ${response.statusText}`);
        return [];
      }

      const data = (await response.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          context_window?: number;
          context_length?: number;
          max_output_tokens?: number;
          max_tokens?: number;
          bf16?: {
            display_name?: string;
            context_window?: number;
            max_output_tokens?: number;
            pricing_usd_per_1m?: { input?: string; output?: string };
          };
        }>;
      };

      const staticModelIds = new Set(this.staticModels.map((m) => m.name));

      return (data.data ?? [])
        .filter((model): model is typeof model & { id: string } => Boolean(model.id) && !staticModelIds.has(model.id!))
        .map((m) => {
          const contextWindow = m.bf16?.context_window ?? m.context_window ?? m.context_length ?? 1_048_576;
          const maxCompletionTokens = m.bf16?.max_output_tokens ?? m.max_output_tokens ?? m.max_tokens ?? 131_072;
          const displayName = m.bf16?.display_name ?? m.name ?? m.id;
          const inputRate = m.bf16?.pricing_usd_per_1m?.input;
          const outputRate = m.bf16?.pricing_usd_per_1m?.output;
          const priceSuffix = inputRate && outputRate ? ` - $${inputRate}/$${outputRate} per 1M` : '';

          return {
            name: m.id,
            label: `${displayName}${priceSuffix}`,
            provider: this.name,
            maxTokenAllowed: contextWindow,
            maxCompletionTokens,
          };
        });
    } catch (error) {
      console.error('Failed to fetch BF16 models:', error);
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

    const { baseUrl, apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: providerSettings?.[this.name],
      serverEnv: serverEnv as any,
      defaultBaseUrlKey: 'BF16_API_BASE_URL',
      defaultApiTokenKey: 'BF16_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider`);
    }

    const openai = createOpenAI({
      baseURL: (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
      apiKey,
    });

    return openai.chat(model);
  }
}
