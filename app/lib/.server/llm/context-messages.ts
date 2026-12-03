import type { UIMessage } from 'ai';
import { extractPropertiesFromMessage, simplifyBoltActions } from './utils';
import { LLMManager } from '~/lib/modules/llm/manager';
import { DEFAULT_PROVIDER_NAME } from '~/lib/modules/llm/provider-metadata';
import { createMessage, getMessageText } from '~/lib/persistence/messageMigration';
import type { IProviderSetting } from '~/types/model';
import { DEFAULT_MODEL } from '~/utils/constants';
import type { createScopedLogger } from '~/utils/logger';

export function prepareContextMessages(messages: UIMessage[]) {
  let currentModel = DEFAULT_MODEL;
  let currentProvider = DEFAULT_PROVIDER_NAME;

  const processedMessages = messages.map((message) => {
    if (message.role === 'user') {
      const { model, provider } = extractPropertiesFromMessage(message);
      currentModel = model;
      currentProvider = provider;

      return message;
    }

    if (message.role === 'assistant') {
      /*
       * Rebuilt through createMessage so the text lands in both `content` and
       * `parts`. convertToModelMessages reads only `parts` and throws on
       * `message.parts.some(...)` when it is undefined, so an assistant
       * message left without parts is a hard TypeError, not a soft degradation.
       */
      let text = simplifyBoltActions(getMessageText(message));
      text = text.replace(/<think>.*?<\/think>/s, '');

      return createMessage({ id: message.id, role: 'assistant', text }) as UIMessage;
    }

    return message;
  });

  return { processedMessages, currentModel, currentProvider };
}

export async function resolveContextProvider(
  currentProvider: string,
  currentModel: string,
  options: { serverEnv?: Env; apiKeys?: Record<string, string>; providerSettings?: Record<string, IProviderSetting> },
  logger: ReturnType<typeof createScopedLogger>,
) {
  const { apiKeys, providerSettings, serverEnv } = options;
  const llmManager = LLMManager.getInstance();
  const provider = llmManager.getProvider(currentProvider) ?? llmManager.getDefaultProvider();
  const staticModels = llmManager.getStaticModelListFromProvider(provider);

  if (!staticModels.some((model) => model.name === currentModel)) {
    const modelsList = [
      ...(provider.staticModels || []),
      ...(await llmManager.getModelListFromProvider(provider, {
        apiKeys,
        providerSettings,
        serverEnv: serverEnv as unknown as Record<string, string> | undefined,
      })),
    ];

    if (!modelsList.length) {
      throw new Error(`No models found for provider ${provider.name}`);
    }

    if (!modelsList.some((model) => model.name === currentModel)) {
      logger.warn(
        `MODEL [${currentModel}] not found in provider [${provider.name}]. Falling back to first model. ${modelsList[0].name}`,
      );
    }
  }

  return provider;
}
