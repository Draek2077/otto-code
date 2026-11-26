import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { saveAppSettings, type AppSettings } from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import type { ComposerTextSource } from "@/composer/text-source";
import type { AgentInputSubmitResult } from "@/composer/submit";
import { autonomousChatKey, autonomousLimit } from "./preferences";
import {
  canFollowSuggestion,
  claimAutonomousSuggestion,
  finishAutonomousSuggestion,
  IDLE_AUTONOMOUS_CHAIN,
  resetAutonomousChain,
  useAutonomousChains,
} from "./chain";

interface ModeWrite {
  key: string;
  enabled?: boolean;
}

export interface AutonomousModeInput {
  serverId: string;
  agentId: string;
  available: boolean;
  settings: AppSettings;
  settingsLoading: boolean;
  suggestion: string | undefined;
  text: ComposerTextSource;
  attachmentCount: number;
  queuedCount: number;
  busy: boolean;
  canSubmit: boolean;
  follow(prompt: string): Promise<AgentInputSubmitResult>;
}

export function useAutonomousMode(input: AutonomousModeInput) {
  const queryClient = useQueryClient();
  const key = autonomousChatKey(input.serverId, input.agentId);
  const saved = input.settings.agentFollowPromptSuggestions[key];
  const enabled = saved === true;
  const limit = autonomousLimit(input.settings.followPromptSuggestionsLimit);
  const chain = useAutonomousChains((state) => state.chains.get(key) ?? IDLE_AUTONOMOUS_CHAIN);
  const latest = useRef(input);
  latest.current = input;
  const draftPresent = useSyncExternalStore(
    input.text.subscribe,
    () => input.text.getSnapshot().length > 0,
    () => input.text.getSnapshot().length > 0,
  );
  const write = useMutation({
    onError: () => queryClient.invalidateQueries({ queryKey: APP_SETTINGS_QUERY_KEY }),
    mutationFn: (action: ModeWrite) =>
      saveAppSettings({
        queryClient,
        updates: (current) => {
          if (action.enabled === undefined && action.key in current.agentFollowPromptSuggestions)
            return {};
          return {
            agentFollowPromptSuggestions: {
              ...current.agentFollowPromptSuggestions,
              [action.key]: action.enabled ?? current.followPromptSuggestions,
            },
          };
        },
      }),
  });
  const { mutate } = write;
  const saving = write.isPending && write.variables.key === key;
  const saveFailed = write.isError && write.variables.key === key;

  useEffect(() => {
    if (!input.available || input.settingsLoading || saved !== undefined || saving || saveFailed)
      return;
    mutate({ key });
  }, [input.available, input.settingsLoading, saved, saving, saveFailed, key, mutate]);

  useEffect(() => {
    if (saved === false) resetAutonomousChain(input.serverId, input.agentId);
  }, [saved, input.serverId, input.agentId]);

  const shouldFollow = canFollowSuggestion({
    enabled:
      input.available &&
      enabled &&
      !input.settingsLoading &&
      !saving &&
      !saveFailed &&
      !chain.error,
    suggestionsEnabled: input.settings.promptSuggestionsEnabled,
    suggestion: input.suggestion,
    draftPresent,
    attachmentCount: input.attachmentCount,
    queuedCount: input.queuedCount,
    busy: input.busy || chain.pending,
    canSubmit: input.canSubmit,
    sentCount: chain.sentCount,
    limit,
  });

  useEffect(() => {
    if (!shouldFollow) return;
    const current = latest.current;
    const suggestion = current.suggestion;
    // The editor and settings can change without waiting for a React render.
    const settings = queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY);
    if (
      !suggestion ||
      current.text.getSnapshot() !== "" ||
      settings?.agentFollowPromptSuggestions[key] !== true
    )
      return;
    const attempt = claimAutonomousSuggestion({
      serverId: current.serverId,
      agentId: current.agentId,
      suggestion,
      limit,
    });
    if (attempt === null) return;
    const complete = (result: AgentInputSubmitResult) =>
      finishAutonomousSuggestion({
        serverId: current.serverId,
        agentId: current.agentId,
        attempt,
        result,
      });
    void current.follow(suggestion.trim()).then(complete, () => complete("failed"));
  }, [shouldFollow, input.suggestion, limit, key, queryClient]);

  const toggle = useCallback(() => mutate({ key, enabled: !enabled }), [mutate, key, enabled]);
  const stop = useCallback(() => mutate({ key, enabled: false }), [mutate, key]);
  const retry = useCallback(() => {
    if (write.variables) mutate(write.variables);
  }, [mutate, write.variables]);

  return useMemo(
    () => ({
      available: input.available,
      enabled,
      pending: saving || input.settingsLoading || saved === undefined,
      saveFailed,
      error: saveFailed ? "Autonomous mode could not be saved. Try again." : chain.error,
      sentCount: chain.sentCount,
      limit,
      toggle,
      stop,
      retry,
    }),
    [
      input.available,
      enabled,
      saving,
      input.settingsLoading,
      saved,
      saveFailed,
      chain.error,
      chain.sentCount,
      limit,
      toggle,
      stop,
      retry,
    ],
  );
}

export async function forgetAutonomousChat(
  queryClient: QueryClient,
  serverId: string,
  agentId: string,
) {
  resetAutonomousChain(serverId, agentId);
  const key = autonomousChatKey(serverId, agentId);
  await saveAppSettings({
    queryClient,
    updates: (current) => {
      const { [key]: _removed, ...remaining } = current.agentFollowPromptSuggestions;
      return { agentFollowPromptSuggestions: remaining };
    },
  });
}
