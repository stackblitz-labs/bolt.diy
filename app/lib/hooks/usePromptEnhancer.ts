import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import type { ProviderInfo } from '~/types/model';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('usePromptEnhancement');
const RESPONSE_IDLE_TIMEOUT_MS = 120_000;
const RATE_LIMIT_STREAM_MARKER = '\u0000bolt-prompt-enhancer-rate-limited\u0000';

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
        let message = `Prompt enhancement failed (HTTP ${response.status})`;

        try {
          const responseBody: unknown = await response.json();

          if (
            typeof responseBody === 'object' &&
            responseBody !== null &&
            'message' in responseBody &&
            typeof responseBody.message === 'string'
          ) {
            message = responseBody.message;
          }
        } catch {
          // Keep the HTTP status message when the endpoint did not return JSON.
        }

        const error = new Error(message) as Error & { statusCode?: number };
        error.statusCode = response.status;
        throw error;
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

          if (enhancedInput.includes(RATE_LIMIT_STREAM_MARKER)) {
            const error = new Error('Prompt enhancement rate limited. Please try again shortly.') as Error & {
              statusCode?: number;
            };
            error.statusCode = 429;
            throw error;
          }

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
        const wasAborted = request.signal.aborted;
        request.abort();
        setInput(input);
        logger.error(error);

        if (!wasAborted) {
          const statusCode = (error as { statusCode?: number })?.statusCode;
          const message = error instanceof Error ? error.message : 'Please try again.';

          toast.error(
            statusCode === 429 || /rate limit|too many requests/i.test(message)
              ? 'Prompt enhancement rate limited. Please try again shortly.'
              : `Unable to enhance prompt: ${message}`,
          );
        }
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
