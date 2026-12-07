import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { BaseProvider } from '~/lib/modules/llm/base-provider';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

const INFERENCE_NET_BASE_URL = 'https://api.inference.net/v1';

interface InferenceNetModelEntry {
  id: string;
  context_length?: number;
  max_output_tokens?: number;
  max_completion_tokens?: number;
  output_modalities?: string[];
}

export default class InferenceNetProvider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.InferenceNet);
  }

  async getDynamicModels(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv?: Record<string, string>,
  ): Promise<ModelInfo[]> {
    const { apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: settings,
      serverEnv: serverEnv as any,
      defaultBaseUrlKey: '',
      defaultApiTokenKey: 'INFERENCE_API_KEY',
    });

    if (!apiKey) {
      return [];
    }

    try {
      const response = await fetch(`${INFERENCE_NET_BASE_URL}/models`, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: this.createTimeoutSignal(5000),
      });

      if (!response.ok) {
        console.error(`Inference.net API error: ${response.statusText}`);
        return [];
      }

      const data = (await response.json()) as { data?: InferenceNetModelEntry[] };
      const staticModelIds = new Set(this.staticModels.map((m) => m.name));

      return (data.data ?? [])
        .filter((model) => {
          if (!model.id || staticModelIds.has(model.id)) {
            return false;
          }

          if (model.output_modalities && !model.output_modalities.includes('text')) {
            return false;
          }

          return true;
        })
        .map((m) => ({
          name: m.id,
          label: `${m.id} (Dynamic)`,
          provider: this.name,
          maxTokenAllowed: m.context_length || 128000,
          ...(m.max_output_tokens || m.max_completion_tokens
            ? { maxCompletionTokens: m.max_output_tokens || m.max_completion_tokens }
            : {}),
        }));
    } catch (error) {
      console.error('Failed to fetch Inference.net models:', error);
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

    const { apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: providerSettings?.[this.name],
      serverEnv: serverEnv as any,
      defaultBaseUrlKey: '',
      defaultApiTokenKey: 'INFERENCE_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider`);
    }

    const openai = createOpenAI({
      baseURL: INFERENCE_NET_BASE_URL,
      apiKey,
    });

    return openai.chat(model);
  }
}
