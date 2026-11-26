import { z } from "zod";

export const FOLLOW_PROMPT_SUGGESTIONS_LIMITS = ["3", "5", "10", "25", "unlimited"] as const;
export type FollowPromptSuggestionsLimit = (typeof FOLLOW_PROMPT_SUGGESTIONS_LIMITS)[number];

export interface AutonomousPreferences {
  followPromptSuggestions: boolean;
  followPromptSuggestionsLimit: FollowPromptSuggestionsLimit;
  agentFollowPromptSuggestions: Record<string, boolean>;
}

export const autonomousDefaults: AutonomousPreferences = {
  followPromptSuggestions: false,
  followPromptSuggestionsLimit: "3",
  agentFollowPromptSuggestions: {},
};

export const autonomousStoredPreferences = {
  followPromptSuggestions: z.boolean().catch(false),
  followPromptSuggestionsLimit: z.enum(FOLLOW_PROMPT_SUGGESTIONS_LIMITS).catch("3"),
  agentFollowPromptSuggestions: z.record(z.string(), z.boolean()).catch({}),
};

export function autonomousChatKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

export function autonomousLimit(value: FollowPromptSuggestionsLimit): number | null {
  return value === "unlimited" ? null : Number(value);
}
