import type { LanguageModel } from 'ai';
import { BaseProvider, getOpenAILikeModel } from '~/lib/modules/llm/base-provider';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

const DEFAULT_BASE_URL = 'https://api.martllm.com/v1';

export default class MartLLMProvider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.MartLLM);
  }

  async getDynamicModels(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv: Record<string, string> = {},
  ): Promise<ModelInfo[]> {
    const { baseUrl: fetchBaseUrl, apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: settings,
      serverEnv,
      defaultBaseUrlKey: 'MARTLLM_API_BASE_URL',
      defaultApiTokenKey: 'MARTLLM_API_KEY',
    });

    if (!apiKey) {
      return [];
    }

    try {
      const response = await fetch(`${fetchBaseUrl || DEFAULT_BASE_URL}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: this.createTimeoutSignal(5000),
      });

      if (!response.ok) {
        console.error(`MartLLM API error: ${response.statusText}`);
        return [];
      }

      const data = (await response.json()) as any;
      const staticModelIds = this.staticModels.map((m) => m.name);

      return (data.data ?? [])
        .filter((model: any) => !staticModelIds.includes(model.id) && model.output_modalities?.includes('text'))
        .map((m: any) => ({
          name: m.id,
          label: `${m.display_name || m.id} (${m.id})`,
          provider: this.name,
          maxTokenAllowed: m.context_length ?? 128000,
          maxCompletionTokens: m.max_output_tokens ?? undefined,
        }));
    } catch (error) {
      console.error('Failed to fetch MartLLM models:', error);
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
      defaultBaseUrlKey: 'MARTLLM_API_BASE_URL',
      defaultApiTokenKey: 'MARTLLM_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider`);
    }

    return getOpenAILikeModel(baseUrl || DEFAULT_BASE_URL, apiKey, model);
  }
}
