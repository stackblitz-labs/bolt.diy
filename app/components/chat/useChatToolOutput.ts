import type { UseChatHelpers } from '@ai-sdk/react';
import type { UIMessage } from 'ai';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { isServerAgentTool } from '~/lib/common/agentLoop';
import {
  getMessageParts,
  getToolCallId,
  getToolInput,
  getToolName,
  isToolCallPart,
} from '~/lib/persistence/messageMigration';
import { chatId } from '~/lib/persistence/useChatHistory';
import { executeTextUtility, getPluginToolName, isSupportedAdapter } from '~/lib/plugins/adapters';
import { pluginDatabase } from '~/lib/plugins/database';
import { pluginManifestSchema } from '~/lib/plugins/schema';
import { PROJECT_TOOL_NAMES } from '~/lib/runtime/projectMcp.tools';
import { workbenchStore } from '~/lib/stores/workbench';
import { TOOL_EXECUTION_APPROVAL } from '~/utils/constants';
import { resolveProjectCallContext } from '~/utils/projectCallContext';

export function isProjectTool(name: string): boolean {
  return PROJECT_TOOL_NAMES.includes(name as (typeof PROJECT_TOOL_NAMES)[number]);
}

export function useChatToolOutput(
  messages: UIMessage[],
  messagesRef: RefObject<UIMessage[]>,
  addToolOutput: UseChatHelpers<UIMessage>['addToolOutput'],
  chatChanged: boolean,
) {
  const executingProjectCallsRef = useRef(new Set<string>());
  const projectToolControllersRef = useRef(new Map<string, AbortController>());
  const projectCallGenerationsRef = useRef(new Map<string, { generation: number; chatId?: string }>());
  const currentProjectGeneration = workbenchStore.projectGeneration.get();

  useEffect(() => {
    const unsubscribe = workbenchStore.projectGeneration.listen(() => {
      for (const controller of projectToolControllersRef.current.values()) {
        controller.abort();
      }
      projectToolControllersRef.current.clear();
    });

    return () => {
      unsubscribe();

      for (const controller of projectToolControllersRef.current.values()) {
        controller.abort();
      }
      projectToolControllersRef.current.clear();
    };
  }, []);

  for (const message of messages) {
    for (const part of getMessageParts(message) ?? []) {
      const callId = getToolCallId(part);
      const name = getToolName(part);

      if (callId && name && isProjectTool(name) && !projectCallGenerationsRef.current.has(callId)) {
        projectCallGenerationsRef.current.set(callId, { generation: currentProjectGeneration, chatId: chatId.get() });
      }
    }
  }

  return useCallback(
    (options: { tool: string; toolCallId: string; output: unknown }) => {
      const { tool, toolCallId, output } = options;

      // Await the server's result; a local approval would overwrite it and prematurely continue the chat.
      if (isServerAgentTool(tool)) {
        return;
      }

      if (tool.startsWith('plugin_')) {
        if (output !== TOOL_EXECUTION_APPROVAL.APPROVE) {
          addToolOutput({
            ...options,
            output: { isError: true, denied: true, error: 'Plugin tool execution was rejected.' },
          });
          return;
        }

        const call = messagesRef.current
          .flatMap((message) => getMessageParts(message) ?? [])
          .find((part) => isToolCallPart(part) && getToolCallId(part) === toolCallId);

        const input = call ? getToolInput(call) : undefined;

        void pluginDatabase
          .getAll()
          .then((installedPlugins) => {
            for (const installed of installedPlugins) {
              if (!installed.enabled) {
                continue;
              }

              const parsed = pluginManifestSchema.safeParse(installed.manifest);

              if (!parsed.success || !isSupportedAdapter(parsed.data)) {
                continue;
              }

              const manifest = parsed.data;
              const toolId = manifest.tools.find((candidate) => getPluginToolName(manifest.id, candidate) === tool);

              if (!toolId || installed.configuration[`toolDisabled:${toolId}`] === true) {
                continue;
              }

              const result = executeTextUtility(toolId, input);
              addToolOutput({ tool, toolCallId, output: result });

              return;
            }

            addToolOutput({
              tool,
              toolCallId,
              output: { isError: true, error: 'This plugin tool is no longer installed, enabled, or permitted.' },
            });
          })
          .catch((error) => {
            addToolOutput({
              tool,
              toolCallId,
              output: { isError: true, error: error instanceof Error ? error.message : 'Plugin tool failed.' },
            });
          });

        return;
      }

      if (!isProjectTool(tool)) {
        addToolOutput(options);
        return;
      }

      const alreadyExecuting = executingProjectCallsRef.current.has(toolCallId);

      if (output === TOOL_EXECUTION_APPROVAL.REJECT) {
        if (!alreadyExecuting) {
          addToolOutput({ ...options, output: { isError: true, denied: true, error: 'Tool execution was rejected.' } });
        }

        return;
      }

      if (output !== TOOL_EXECUTION_APPROVAL.APPROVE) {
        addToolOutput(options);
        return;
      }

      if (alreadyExecuting) {
        return;
      }

      let input: unknown;

      for (const message of messagesRef.current) {
        const parts = getMessageParts(message) ?? [];
        const call = parts.find((part) => isToolCallPart(part) && getToolCallId(part) === toolCallId);

        if (call) {
          input = getToolInput(call);
          break;
        }
      }

      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        addToolOutput({
          tool,
          toolCallId,
          output: { isError: true, error: 'Approved tool input was not available.' },
        });
        return;
      }

      const origin = projectCallGenerationsRef.current.get(toolCallId);

      const executionContext = resolveProjectCallContext(
        origin,
        { generation: workbenchStore.projectGeneration.get(), chatId: chatId.get() },
        chatChanged,
      );

      if (origin && !executionContext) {
        addToolOutput({
          tool,
          toolCallId,
          output: { isError: true, error: 'The active project changed before this approval.' },
        });
        return;
      }

      executingProjectCallsRef.current.add(toolCallId);

      const abortController = new AbortController();
      projectToolControllersRef.current.set(toolCallId, abortController);
      void import('~/lib/runtime/projectMcp')
        .then(({ callProjectMcpTool }) => {
          abortController.signal.throwIfAborted();
          return callProjectMcpTool(tool, input as Record<string, unknown>, {
            signal: abortController.signal,
            generation: executionContext?.generation,
            chatId: executionContext?.chatId,
          });
        })
        .then((result) => {
          if (abortController.signal.aborted) {
            return;
          }

          const mcpResult = result as unknown as {
            content?: Array<{ type: string; text?: string }>;
            structuredContent?: Record<string, unknown>;
            isError?: boolean;
          };
          const resultText = (mcpResult.content ?? [])
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('\n');
          const toolOutput = mcpResult.isError
            ? {
                ...mcpResult.structuredContent,
                isError: true,
                error: mcpResult.structuredContent?.error ?? (resultText || 'Project MCP tool failed.'),
              }
            : (mcpResult.structuredContent ?? { content: mcpResult.content ?? [] });
          addToolOutput({ tool, toolCallId, output: toolOutput });
        })
        .catch((error) => {
          if (abortController.signal.aborted) {
            return;
          }

          addToolOutput({
            tool,
            toolCallId,
            output: { isError: true, error: error instanceof Error ? error.message : String(error) },
          });
        })
        .finally(() => {
          executingProjectCallsRef.current.delete(toolCallId);
          projectToolControllersRef.current.delete(toolCallId);
        });
    },
    [addToolOutput, chatChanged, messagesRef],
  );
}
