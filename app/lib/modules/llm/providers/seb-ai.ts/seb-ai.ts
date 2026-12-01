import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { BaseProvider } from '~/lib/modules/llm/base-provider';
import type { ModelInfo } from '~/lib/modules/llm/types';
import type { IProviderSetting } from '~/types/model';

const SEB_AI_BASE_URL = 'https://sebaioffical.lovable.app/api/sebaiapi';

/*
 * Seb AI publishes no context windows, so static models use bolt.diy's
 * own fallback maxTokenAllowed of 8000 for unknown models. This is not a
 * Seb AI specification.
 *
 * Seb AI authenticates with the X-API-Key header. createOpenAI also sends
 * an Authorization: Bearer header alongside it; Seb AI reads X-API-Key
 * and ignores the extra Bearer header.
 */
export default class SebAIProvider extends BaseProvider {
  constructor() {
    super({
      name: 'SebAI',
      getApiKeyLink: 'https://sebaioffical.lovable.app',
      config: {
        apiTokenKey: 'SEB_AI_API_KEY',
      },
      staticModels: [
        { name: 'seb-ai-s1', label: 'Seb AI S1', provider: 'SebAI', maxTokenAllowed: 8000 },
        { name: 'seb-ai-s1-pro', label: 'Seb AI S1 Pro', provider: 'SebAI', maxTokenAllowed: 8000 },
        { name: 'seb-ai-s2', label: 'Seb AI S2', provider: 'SebAI', maxTokenAllowed: 8000 },
        { name: 'seb-ai-coder', label: 'Seb AI Coder', provider: 'SebAI', maxTokenAllowed: 8000 },
        { name: 'seb-ai-s3', label: 'Seb AI S3 (Advanced)', provider: 'SebAI', maxTokenAllowed: 8000 },
        { name: 'seb-ai-s4', label: 'Seb AI S4', provider: 'SebAI', maxTokenAllowed: 8000 },
        { name: 'seb-ai-s4-1', label: 'Seb AI S4.1', provider: 'SebAI', maxTokenAllowed: 8000 },
      ],
    });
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
      defaultApiTokenKey: 'SEB_AI_API_KEY',
    });

    if (!apiKey) {
      return [];
    }

    try {
      const response = await fetch(`${SEB_AI_BASE_URL}/models`, {
        headers: {
          'X-API-Key': apiKey,
        },
        signal: this.createTimeoutSignal(5000),
      });

      if (!response.ok) {
        console.error(`Seb AI API error: ${response.statusText}`);
        return [];
      }

      const data = (await response.json()) as any;
      const staticModelIds = this.staticModels.map((m) => m.name);

      // Filter out models we already have in staticModels
      const dynamicModels =
        data.data
          ?.filter((model: any) => !staticModelIds.includes(model.id))
          .map((m: any) => ({
            name: m.id,
            label: `${m.id} (Dynamic)`,
            provider: this.name,
            maxTokenAllowed: 8000,
          })) || [];

      return dynamicModels;
    } catch (error) {
      console.error(`Failed to fetch Seb AI models:`, error);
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
      defaultApiTokenKey: 'SEB_AI_API_KEY',
    });

    if (!apiKey) {
      throw new Error(`Missing API key for ${this.name} provider`);
    }

    const sebAI = createOpenAI({
      baseURL: SEB_AI_BASE_URL,
      apiKey,
      headers: {
        'X-API-Key': apiKey,
      },
    });

    return sebAI.chat(model);
  }
}
