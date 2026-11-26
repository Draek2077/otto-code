import type { ProviderUsage } from "../../../server/provider.js";
import type { ContextUsageReport } from "../../context-usage.js";
import { estimateTokens } from "./context-history.js";
import type { StoredMessage } from "./prompt-content.js";

/** Only numeric weights survive the request. Compacted history is already resolved by the caller. */
export function requestContextUsage(
  system: string,
  tools: readonly unknown[],
  messages: readonly StoredMessage[],
  maxTokens: number | undefined,
  usage?: ProviderUsage,
): ContextUsageReport {
  const weights = [
    { name: "System prompt", tokens: system ? Math.ceil(system.length / 4) + 8 : 0 },
    { name: "Tools", tokens: tools.length ? Math.ceil(JSON.stringify(tools).length / 4) : 0 },
    { name: "Messages", tokens: estimateTokens(messages) },
  ];
  const estimatedInput = weights.reduce((sum, row) => sum + row.tokens, 0);
  const measured = typeof usage?.inputTokens === "number" && typeof usage.outputTokens === "number";
  // Cached input is already included in prompt_tokens; reasoning is included in completion_tokens.
  const input = measured ? usage.inputTokens! : estimatedInput;
  const output = measured ? usage.outputTokens! : 0;
  let assigned = 0;
  const categories = weights.map((row, index) => {
    let tokens = estimatedInput ? Math.floor((input * row.tokens) / estimatedInput) : 0;
    if (index === weights.length - 1) tokens = input - assigned;
    assigned += tokens;
    return {
      name: row.name,
      tokens: tokens + (row.name === "Messages" ? output : 0),
      kind: "used" as const,
    };
  });
  return {
    capturedAt: new Date().toISOString(),
    usedTokens: input + output,
    ...(typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? { maxTokens }
      : {}),
    totalSource: measured ? "reported" : "estimated",
    statistics: usage,
    breakdown: { source: "estimated", categories },
  };
}
