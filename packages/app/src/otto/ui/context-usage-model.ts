import type { ContextUsageReport } from "@getpaseo/plugin/otto/context-usage";
import type { AgentUsage } from "@getpaseo/protocol/agent-types";

export interface ContextWindowSummary {
  percentage: number;
  usedTokens: number;
  maxTokens: number;
}

function currentRequestCategories(
  current: ContextWindowSummary | null,
  usage: AgentUsage | undefined,
) {
  if (!current || !usage) return null;
  const { inputTokens, outputTokens } = usage;
  if (typeof inputTokens !== "number" || typeof outputTokens !== "number") return null;
  if (
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    inputTokens < 0 ||
    outputTokens < 0
  )
    return null;
  // All values must describe the same observed window. Turn/session billing totals cannot fill it.
  if (
    usage.contextWindowUsedTokens !== current.usedTokens ||
    usage.contextWindowMaxTokens !== current.maxTokens ||
    inputTokens + outputTokens !== current.usedTokens
  )
    return null;
  return [
    { name: "Input context", tokens: inputTokens, kind: "used" as const },
    { name: "Assistant output", tokens: outputTokens, kind: "used" as const },
  ];
}
export function contextUsageView(
  report: ContextUsageReport | undefined,
  current: ContextWindowSummary | null,
  observed?: AgentUsage,
) {
  const reportedCategories = report?.breakdown?.categories ?? [];
  const requestCategories =
    reportedCategories.length === 0 ? currentRequestCategories(current, observed) : null;
  const details = requestCategories ? undefined : report;
  const used = details ? details.usedTokens : current?.usedTokens;
  const max = details ? details.maxTokens : current?.maxTokens;
  const percentage = used !== undefined && max !== undefined && max > 0 ? (used / max) * 100 : null;
  const categories = requestCategories ?? reportedCategories;
  return {
    used,
    max,
    percentage,
    estimated: details?.totalSource === "estimated",
    categoriesEstimated: !requestCategories,
    hasBreakdown: categories.length > 0,
    categories: categories
      .filter((row) => row.kind === "used")
      .toSorted((a, b) => b.tokens - a.tokens),
    reserved: categories.filter((row) => row.kind === "buffer"),
    deferred: categories.filter((row) => row.kind === "deferred"),
  };
}
export type ContextUsageView = ReturnType<typeof contextUsageView>;
