import { useState } from 'react';
import type { ProviderInfo } from '~/types/model';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('usePromptEnhancement');

export function usePromptEnhancer() {
  const [enhancingPrompt, setEnhancingPrompt] = useState(false);
  const [promptEnhanced, setPromptEnhanced] = useState(false);

  const resetEnhancer = () => {
    setEnhancingPrompt(false);
    setPromptEnhanced(false);
  };

  const enhancePrompt = async (
    input: string,
    setInput: (value: string) => void,
    model: string,
    provider: ProviderInfo,
    apiKeys?: Record<string, string>,
  ) => {
    setEnhancingPrompt(true);
    setPromptEnhanced(false);

    try {
      const response = await fetch('/api/enhancer', {
        method: 'POST',
        body: JSON.stringify({ message: input, model, provider, apiKeys }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Prompt enhancement failed (HTTP ${response.status})`);
      }

      const decoder = new TextDecoder();
      const reader = response.body.getReader();

      let enhancedInput = '';

      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        enhancedInput += decoder.decode(next.value, { stream: true });
        setInput(enhancedInput);
      }

      enhancedInput += decoder.decode();

      if (enhancedInput) {
        setInput(enhancedInput);
        setPromptEnhanced(true);
      } else {
        setInput(input);
      }
    } catch (error) {
      setInput(input);
      logger.error(error);
    } finally {
      setEnhancingPrompt(false);
    }
  };

  return { enhancingPrompt, promptEnhanced, enhancePrompt, resetEnhancer };
}
