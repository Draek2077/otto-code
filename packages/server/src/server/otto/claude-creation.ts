import type {
  AgentCreateConfigUnattendedInput,
  ResolveAgentCreateConfigInput,
  ResolveAgentCreateConfigResult,
} from "../agent/agent-sdk-types.js";
import {
  isDefaultAgentCreateConfigUnattended,
  resolveDefaultAgentCreateConfig,
} from "../agent/create-agent-mode.js";

// Claude's static catalog marks Bypass as unattended. Its dynamic catalog
// may omit that flag. Keep the guarded SDK mode out of the picker and use
// it for unobserved schedules and artifacts in either case.
export function resolveClaudeCreation(
  input: ResolveAgentCreateConfigInput,
): ResolveAgentCreateConfigResult {
  if (input.requestedMode === "dontAsk")
    return { modeId: "dontAsk", providerOptions: input.providerOptions };
  const resolved = resolveDefaultAgentCreateConfig(input);
  if (
    !input.unattended ||
    input.requestedMode === "plan" ||
    input.requestedMode === "bypassPermissions"
  )
    return resolved;
  return { ...resolved, modeId: "dontAsk" };
}

// A guarded parent must still be recognized as unattended when a child
// uses another provider. The SDK picker never advertises this mode.
export function isClaudeCreationUnattended(input: AgentCreateConfigUnattendedInput): boolean {
  return (
    input.modeId === "dontAsk" ||
    input.modeId === "bypassPermissions" ||
    isDefaultAgentCreateConfigUnattended(input)
  );
}
