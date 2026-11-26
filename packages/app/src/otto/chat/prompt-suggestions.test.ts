import { afterEach, expect, it } from "vitest";
import {
  canFollowSuggestion,
  claimAutonomousSuggestion,
  finishAutonomousSuggestion,
  resetAutonomousChain,
  useAutonomousChains,
  type AutonomousConditions,
} from "./autonomous/chain";
import {
  autonomousChatKey,
  autonomousLimit,
  autonomousStoredPreferences,
} from "./autonomous/preferences";
import { z } from "zod";
import {
  clearHostPromptSuggestions,
  storePromptSuggestion,
  takePromptSuggestion,
  usePromptSuggestions,
} from "./prompt-suggestions";

afterEach(() => {
  usePromptSuggestions.setState({ hosts: new Map() });
  useAutonomousChains.setState({ chains: new Map() });
});

const ready: AutonomousConditions = {
  enabled: true,
  suggestionsEnabled: true,
  suggestion: "Continue.",
  draftPresent: false,
  attachmentCount: 0,
  queuedCount: 0,
  busy: false,
  canSubmit: true,
  sentCount: 0,
  limit: 3,
};

it.each<Partial<AutonomousConditions>>([
  { enabled: false },
  { suggestionsEnabled: false },
  { suggestion: null },
  { suggestion: " " },
  { draftPresent: true },
  { attachmentCount: 1 },
  { queuedCount: 1 },
  { busy: true },
  { canSubmit: false },
  { sentCount: 3 },
])("does not automatically follow when blocked by %j", (blocked) => {
  expect(canFollowSuggestion({ ...ready, ...blocked })).toBe(false);
});

it("honors finite limits and an explicit Unlimited choice", () => {
  expect(canFollowSuggestion({ ...ready, sentCount: 2 })).toBe(true);
  expect(canFollowSuggestion({ ...ready, sentCount: 100, limit: null })).toBe(true);
  expect(autonomousLimit("25")).toBe(25);
  expect(autonomousLimit("unlimited")).toBeNull();
});

it("retains the old settings, including saved off states", () => {
  const schema = z.object(autonomousStoredPreferences);
  expect(schema.parse({})).toEqual({
    followPromptSuggestions: false,
    followPromptSuggestionsLimit: "3",
    agentFollowPromptSuggestions: {},
  });
  const saved = {
    followPromptSuggestions: true,
    followPromptSuggestionsLimit: "unlimited",
    agentFollowPromptSuggestions: { "host:chat": false },
  };
  expect(schema.parse(saved)).toEqual(saved);
  expect(schema.parse({ followPromptSuggestionsLimit: "0" }).followPromptSuggestionsLimit).toBe(
    "3",
  );
});

it("claims a prediction once across composers and counts repeated next-turn text", () => {
  storePromptSuggestion("host", "chat", "Continue.");
  const input = { serverId: "host", agentId: "chat", suggestion: "Continue.", limit: 3 };
  const attempt = claimAutonomousSuggestion(input);
  expect(typeof attempt).toBe("number");
  expect(claimAutonomousSuggestion(input)).toBeNull();
  if (attempt === null) throw new Error("Expected the first claim");
  finishAutonomousSuggestion({ ...input, attempt, result: "submitted" });
  storePromptSuggestion("host", "chat", "Continue.");
  expect(typeof claimAutonomousSuggestion(input)).toBe("number");
  expect(
    useAutonomousChains.getState().chains.get(autonomousChatKey("host", "chat"))?.sentCount,
  ).toBe(2);
});

it("keeps hosts and chats independent, and ignores completion after a user resets the chain", () => {
  storePromptSuggestion("host", "chat", "Continue.");
  const input = { serverId: "host", agentId: "chat", suggestion: "Continue.", limit: 3 };
  const attempt = claimAutonomousSuggestion(input);
  if (attempt === null) throw new Error("Expected a claim");
  resetAutonomousChain("host", "other");
  expect(useAutonomousChains.getState().chains.size).toBe(1);
  resetAutonomousChain("host", "chat");
  finishAutonomousSuggestion({ ...input, attempt, result: "submitted" });
  expect(useAutonomousChains.getState().chains.size).toBe(0);
});

it("stops after a failed send and does not consume another prediction", () => {
  storePromptSuggestion("host", "chat", "Continue.");
  const input = { serverId: "host", agentId: "chat", suggestion: "Continue.", limit: 3 };
  const attempt = claimAutonomousSuggestion(input);
  if (attempt === null) throw new Error("Expected a claim");
  finishAutonomousSuggestion({ ...input, attempt, result: "failed" });
  storePromptSuggestion("host", "chat", "Continue.");
  expect(claimAutonomousSuggestion(input)).toBeNull();
  expect(usePromptSuggestions.getState().hosts.get("host")?.get("chat")).toBe("Continue.");
  expect(useAutonomousChains.getState().chains.get("host:chat")?.sentCount).toBe(0);
});

it("only consumes the current prediction for the exact host and chat", () => {
  storePromptSuggestion("host-1", "chat", "older");
  storePromptSuggestion("host-1", "chat", "current");
  storePromptSuggestion("host-2", "chat", "other host");
  expect(takePromptSuggestion("host-1", "chat", "older")).toBe(false);
  expect(takePromptSuggestion("host-1", "chat", "current")).toBe(true);
  expect(takePromptSuggestion("host-1", "chat", "current")).toBe(false);
  expect(usePromptSuggestions.getState().hosts.get("host-2")?.get("chat")).toBe("other host");
  clearHostPromptSuggestions("host-2");
  expect(usePromptSuggestions.getState().hosts.size).toBe(0);
});
