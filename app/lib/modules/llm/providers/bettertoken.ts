import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { BaseProvider } from '~/lib/modules/llm/base-provider';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

interface BetterTokenModelsResponse {
  data?: Array<{
    id: string;
    context_length?: number;
  }>;
}

export default class BetterTokenProvider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.BetterToken);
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
      defaultBaseUrlKey: '',
      defaultApiTokenKey: 'BETTERTOKEN_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key configuration for ${this.name} provider`);
    }

    const baseUrl = (fetchBaseUrl || 'https://bettertoken.ai/v1').replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });

    if (!response.ok) {
      throw new Error(`BetterToken model list request failed (${response.status}).`);
    }

    const res = (await response.json()) as BetterTokenModelsResponse;
    const data = Array.isArray(res.data) ? res.data : [];
    const staticModelIds = new Set(this.staticModels.map((m) => m.name));

    return data
      .filter((m) => m && typeof m.id === 'string' && !staticModelIds.has(m.id))
      .map((m) => ({
        name: m.id,
        label: m.id,
        provider: this.name,
        maxTokenAllowed: m.context_length || 128000,
      }));
  }

  getModelInstance(options: {
    model: string;
    serverEnv: Env;
    apiKeys?: Record<string, string>;
    providerSettings?: Record<string, IProviderSetting>;
  }): LanguageModel {
    const { model, serverEnv, apiKeys, providerSettings } = options;

    const { baseUrl: fetchBaseUrl, apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: providerSettings?.[this.name],
      serverEnv: serverEnv as any,
      defaultBaseUrlKey: '',
      defaultApiTokenKey: 'BETTERTOKEN_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key configuration for ${this.name} provider`);
    }

    const baseUrl = (fetchBaseUrl || 'https://bettertoken.ai/v1').replace(/\/+$/, '');
    const openai = createOpenAI({
      baseURL: `${baseUrl}/`,
      apiKey,
    });

    return openai.chat(model);
  }
}
