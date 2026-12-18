import type { LanguageModel } from 'ai';
import { BaseProvider, getOpenAILikeModel } from '~/lib/modules/llm/base-provider';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

const DEFAULT_GENMAGIC_BASE_URL = 'https://genmagic.co/api/v1';

interface GenMagicCatalogModel {
  id: string;
  name?: string;
  category?: string;
  context_length?: number;
  max_output_tokens?: number;
  output_modalities?: string[];
  architecture?: { output_modalities?: string[] };
  pricing?: {
    prompt_usd_per_million?: number;
    completion_usd_per_million?: number;
  };
}

interface GenMagicModelsResponse {
  data?: GenMagicCatalogModel[];
}

export default class GenMagicProvider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.GenMagic);
  }

  async getDynamicModels(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv: Record<string, string> = {},
  ): Promise<ModelInfo[]> {
    try {
      const { baseUrl: configuredBaseUrl, apiKey } = this.getProviderBaseUrlAndKey({
        apiKeys,
        providerSettings: settings,
        serverEnv,
        defaultBaseUrlKey: 'GENMAGIC_API_BASE_URL',
        defaultApiTokenKey: 'GENMAGIC_API_KEY',
      });

      const baseUrl = (configuredBaseUrl || DEFAULT_GENMAGIC_BASE_URL).replace(/\/+$/, '');

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const response = await fetch(`${baseUrl}/models`, { headers });

      if (!response.ok) {
        throw new Error(`GenMagic model list request failed (${response.status}).`);
      }

      const payload = (await response.json()) as GenMagicModelsResponse;
      const models = payload.data ?? [];

      return models
        .filter((model) => {
          if (model.category) {
            return model.category === 'text';
          }

          const out = model.output_modalities ?? model.architecture?.output_modalities;

          return !out || out.includes('text');
        })
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((model) => {
          const contextWindow = model.context_length || 128000;
          const promptUsd = Number(model.pricing?.prompt_usd_per_million ?? 0);
          const completionUsd = Number(model.pricing?.completion_usd_per_million ?? 0);

          const isFree =
            model.id.endsWith(':free') ||
            (Number.isFinite(promptUsd) &&
              Number.isFinite(completionUsd) &&
              promptUsd === 0 &&
              completionUsd === 0 &&
              model.pricing?.prompt_usd_per_million !== undefined);
          const contextLabel =
            contextWindow >= 1_000_000
              ? `${Math.floor(contextWindow / 1_000_000)}M`
              : `${Math.floor(contextWindow / 1000)}k`;

          const priceLabel = isFree ? 'free' : `in:$${promptUsd.toFixed(2)} out:$${completionUsd.toFixed(2)}`;

          return {
            name: model.id,
            label: `${model.name || model.id} - ${priceLabel} - context ${contextLabel}`,
            provider: this.name,
            isFree,
            maxTokenAllowed: contextWindow,
            ...(model.max_output_tokens ? { maxCompletionTokens: model.max_output_tokens } : {}),
          };
        });
    } catch (error) {
      console.error('Error getting GenMagic models:', error);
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

    const { baseUrl: configuredBaseUrl, apiKey } = this.getProviderBaseUrlAndKey({
      apiKeys,
      providerSettings: providerSettings?.[this.name],
      serverEnv: serverEnv as any,
      defaultBaseUrlKey: 'GENMAGIC_API_BASE_URL',
      defaultApiTokenKey: 'GENMAGIC_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider`);
    }

    const baseUrl = configuredBaseUrl || DEFAULT_GENMAGIC_BASE_URL;

    return getOpenAILikeModel(baseUrl, apiKey, model);
  }
}
