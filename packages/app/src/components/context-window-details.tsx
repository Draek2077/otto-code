// OTTO(context-usage): one context breakdown precedes the separate account-usage section.
import { AgentUsage } from "@/usage";
import { useAgentUsage } from "@/usage/queries";
import { UsageDetailsPopup } from "@/otto/ui/usage-details-button";
import { ContextUsageDetails } from "@/otto/ui/context-usage-details"; // OTTO(context-usage)
import type { AgentMetric } from "@getpaseo/protocol/agent-types";
import { MetricsList } from "./metrics-list";

interface ContextWindowDetailsProps {
  serverId: string;
  agentId: string;
  context: {
    percentage: number;
    usedTokens: number;
    maxTokens: number;
  } | null;
  sessionCost: string | null;
  /** What the provider reports about the session. A reported cost replaces `sessionCost`. */
  sessionMetrics: AgentMetric[];
  /** The hover card and tooltip title themselves; the sheet's header carries the title instead. */
  showTitle: boolean;
  refreshable: boolean;
}

/**
 * What the context window meter opens: how full the window is, what the provider reports about the
 * session, then the usage of the agent's account. The desktop hover card, the native wide tooltip, and the compact sheet all render it.
 */
export function ContextWindowDetails({
  serverId,
  agentId,
  context,
  sessionCost,
  sessionMetrics,
  showTitle,
  refreshable,
}: ContextWindowDetailsProps) {
  const providerReportsCost = sessionMetrics.some(
    (metric) => metric.label.toLowerCase() === "cost",
  );
  const usage = useAgentUsage(serverId, agentId);
  return (
    <UsageDetailsPopup>
      <ContextUsageDetails
        serverId={serverId}
        agentId={agentId}
        context={context}
        sessionCost={providerReportsCost ? null : sessionCost}
        showTitle={showTitle}
      />
      {sessionMetrics.length > 0 ? <MetricsList metrics={sessionMetrics} /> : null}
      <AgentUsage serverId={serverId} agentId={agentId} refreshable={refreshable} view={usage} />
    </UsageDetailsPopup>
  );
}
