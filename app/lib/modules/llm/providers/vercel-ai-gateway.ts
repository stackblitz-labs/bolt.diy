import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { BaseProvider } from '~/lib/modules/llm/base-provider';
import { PROVIDER_METADATA } from '~/lib/modules/llm/provider-metadata';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

interface GatewayModel {
  id: string;
  name?: string;
  type?: string;
  context_window?: number;
  max_tokens?: number;
}

interface GatewayModelsResponse {
  data: GatewayModel[];
}

const VERCEL_AI_GATEWAY_BASE_URL = 'https://ai-gateway.vercel.sh/v1';

export default class VercelAIGatewayProvider extends BaseProvider {
  constructor() {
    super(PROVIDER_METADATA.VercelAIGateway);
  }

  async getDynamicModels(
    apiKeys?: Record<string, string>,
    settings?: IProviderSetting,
    serverEnv: Record<string, string> = {},
  ): Promise<ModelInfo[]> {
    try {
      const { apiKey } = this.getProviderBaseUrlAndKey({
        apiKeys,
        providerSettings: settings,
        serverEnv: serverEnv as any,
        defaultBaseUrlKey: '',
        defaultApiTokenKey: 'AI_GATEWAY_API_KEY',
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const response = await fetch(`${VERCEL_AI_GATEWAY_BASE_URL}/models`, {
        headers,
      });

      if (!response.ok) {
        throw new Error(`Vercel AI Gateway model list request failed (${response.status}).`);
      }

      const data = (await response.json()) as GatewayModelsResponse;

      return (data.data ?? [])
        .filter((m) => !m.type || m.type === 'language')
        .sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))
        .map((m) => ({
          name: m.id,
          label: `${m.name ?? m.id} (Vercel AI Gateway)`,
          provider: this.name,
          maxTokenAllowed: Math.min(m.context_window ?? 128000, 2000000),
          maxCompletionTokens: m.max_tokens ?? 16384,
        }));
    } catch (error) {
      console.error('Error getting Vercel AI Gateway models:', error);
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
      defaultApiTokenKey: 'AI_GATEWAY_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider`);
    }

    const gateway = createOpenAI({
      baseURL: VERCEL_AI_GATEWAY_BASE_URL,
      apiKey,
    });

    return gateway.chat(model);
  }
}
