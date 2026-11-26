import { create } from "zustand";
import { takePromptSuggestion } from "../prompt-suggestions";
import { autonomousChatKey } from "./preferences";
import type { AgentInputSubmitResult } from "@/composer/submit";

export interface AutonomousChain {
  sentCount: number;
  pending: boolean;
  attempt: number;
  error: string | null;
}

export const IDLE_AUTONOMOUS_CHAIN: AutonomousChain = {
  sentCount: 0,
  pending: false,
  attempt: 0,
  error: null,
};

export const useAutonomousChains = create<{ chains: ReadonlyMap<string, AutonomousChain> }>(() => ({
  chains: new Map(),
}));

export interface AutonomousConditions {
  enabled: boolean;
  suggestionsEnabled: boolean;
  suggestion: string | null | undefined;
  draftPresent: boolean;
  attachmentCount: number;
  queuedCount: number;
  busy: boolean;
  canSubmit: boolean;
  sentCount: number;
  limit: number | null;
}

export function canFollowSuggestion(input: AutonomousConditions): boolean {
  return (
    input.enabled &&
    input.suggestionsEnabled &&
    Boolean(input.suggestion?.trim()) &&
    !input.draftPresent &&
    input.attachmentCount === 0 &&
    input.queuedCount === 0 &&
    !input.busy &&
    input.canSubmit &&
    (input.limit === null || input.sentCount < input.limit)
  );
}

let nextAttempt = 0;

// Every retained composer for this chat shares the claim. A second surface
// cannot submit the same transient prediction while the first RPC is pending.
export function claimAutonomousSuggestion(input: {
  serverId: string;
  agentId: string;
  suggestion: string;
  limit: number | null;
}): number | null {
  const key = autonomousChatKey(input.serverId, input.agentId);
  const state = useAutonomousChains.getState();
  const chain = state.chains.get(key) ?? IDLE_AUTONOMOUS_CHAIN;
  if (chain.pending || chain.error) return null;
  if (input.limit !== null && chain.sentCount >= input.limit) return null;
  if (!takePromptSuggestion(input.serverId, input.agentId, input.suggestion)) return null;
  const attempt = ++nextAttempt;
  const chains = new Map(state.chains);
  chains.set(key, { sentCount: chain.sentCount + 1, pending: true, attempt, error: null });
  useAutonomousChains.setState({ chains });
  return attempt;
}

export function finishAutonomousSuggestion(input: {
  serverId: string;
  agentId: string;
  attempt: number;
  result: AgentInputSubmitResult;
}): void {
  const key = autonomousChatKey(input.serverId, input.agentId);
  useAutonomousChains.setState((state) => {
    const chain = state.chains.get(key);
    if (!chain || chain.attempt !== input.attempt) return state;
    const submitted = input.result === "submitted";
    const chains = new Map(state.chains);
    chains.set(key, {
      ...chain,
      sentCount: submitted ? chain.sentCount : chain.sentCount - 1,
      pending: false,
      error: submitted
        ? null
        : "The suggested prompt could not be sent. Review the message box before continuing.",
    });
    return { chains };
  });
}

export function resetAutonomousChain(serverId: string, agentId: string): void {
  const key = autonomousChatKey(serverId, agentId);
  useAutonomousChains.setState((state) => {
    if (!state.chains.has(key)) return state;
    const chains = new Map(state.chains);
    chains.delete(key);
    return { chains };
  });
}
