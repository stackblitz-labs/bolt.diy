import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderInfo } from '~/types/model';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('usePromptEnhancement');
const RESPONSE_IDLE_TIMEOUT_MS = 120_000;

export function usePromptEnhancer() {
  const [enhancingPrompt, setEnhancingPrompt] = useState(false);
  const [promptEnhanced, setPromptEnhanced] = useState(false);
  const activeRequest = useRef<AbortController | undefined>(undefined);

  const resetEnhancer = useCallback(() => {
    activeRequest.current?.abort();
    activeRequest.current = undefined;
    setEnhancingPrompt(false);
    setPromptEnhanced(false);
  }, []);

  useEffect(
    () => () => {
      activeRequest.current?.abort();
      activeRequest.current = undefined;
    },
    [],
  );

  const enhancePrompt = async (
    input: string,
    setInput: (value: string) => void,
    model: string,
    provider: ProviderInfo,
    apiKeys?: Record<string, string>,
  ) => {
    activeRequest.current?.abort();

    const request = new AbortController();
    activeRequest.current = request;
    setEnhancingPrompt(true);
    setPromptEnhanced(false);

    const abortOnIdle = () => request.abort(new DOMException('Prompt enhancement timed out', 'TimeoutError'));

    let idleTimer = setTimeout(abortOnIdle, RESPONSE_IDLE_TIMEOUT_MS);

    try {
      const response = await fetch('/api/enhancer', {
        method: 'POST',
        body: JSON.stringify({ message: input, model, provider, apiKeys }),
        signal: request.signal,
      });
      request.signal.throwIfAborted();

      if (!response.ok || !response.body) {
        throw new Error(`Prompt enhancement failed (HTTP ${response.status})`);
      }

      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      const reader = response.body.getReader();

      let enhancedInput = '';
      let hasContent = false;

      try {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(abortOnIdle, RESPONSE_IDLE_TIMEOUT_MS);

        for (let next = await reader.read(); !next.done; next = await reader.read()) {
          request.signal.throwIfAborted();
          clearTimeout(idleTimer);
          idleTimer = setTimeout(abortOnIdle, RESPONSE_IDLE_TIMEOUT_MS);

          const text = decoder.decode(next.value, { stream: true });
          enhancedInput += text;
          hasContent ||= text.trim().length > 0;

          if (text && hasContent) {
            setInput(enhancedInput);
          }
        }

        request.signal.throwIfAborted();
      } finally {
        reader.releaseLock();
      }

      // Flush the decoder so an incomplete final UTF-8 sequence fails the request.
      decoder.decode();

      if (hasContent) {
        setPromptEnhanced(true);
      }
    } catch (error) {
      if (activeRequest.current === request) {
        request.abort();
        setInput(input);
        logger.error(error);
      }
    } finally {
      clearTimeout(idleTimer);

      if (activeRequest.current === request) {
        activeRequest.current = undefined;
        setEnhancingPrompt(false);
      }
    }
  };

  return { enhancingPrompt, promptEnhanced, enhancePrompt, resetEnhancer };
}
