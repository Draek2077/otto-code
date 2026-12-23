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
function observedWindow(observed?: AgentUsage): ContextWindowSummary | null {
  const liveUsed = observed?.contextWindowUsedTokens;
  const liveMax = observed?.contextWindowMaxTokens;
  return liveUsed !== undefined &&
    Number.isFinite(liveUsed) &&
    liveUsed >= 0 &&
    liveMax !== undefined &&
    Number.isFinite(liveMax) &&
    liveMax > 0
    ? { usedTokens: liveUsed, maxTokens: liveMax, percentage: (liveUsed / liveMax) * 100 }
    : null;
}

export function contextUsageView(
  report: ContextUsageReport | undefined,
  current: ContextWindowSummary | null,
  observed?: AgentUsage,
) {
  // The popup can open before the first usage event. Use the same live pair as
  // the composer while its opening snapshot and the cached host read are empty.
  const window = current ?? observedWindow(observed);
  const reportedCategories = report?.breakdown?.categories ?? [];
  const requestCategories =
    reportedCategories.length === 0 ? currentRequestCategories(window, observed) : null;
  // A host count with an unknown limit must stay unknown. Never splice the
  // limit of a different reading onto that count.
  const details = requestCategories || report?.usedTokens === undefined ? undefined : report;
  const used = details ? details.usedTokens : window?.usedTokens;
  const max = details ? details.maxTokens : window?.maxTokens;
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
