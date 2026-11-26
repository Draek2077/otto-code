// OTTO(context-usage): one context breakdown precedes the separate account-usage section.
import { AgentUsage } from "@/usage";
import { useAgentUsage } from "@/usage/queries";
import { UsageDetailsPopup } from "@/otto/ui/usage-details-button";
import { ContextUsageDetails } from "@/otto/ui/context-usage-details"; // OTTO(context-usage)

interface ContextWindowDetailsProps {
  serverId: string;
  agentId: string;
  context: {
    percentage: number;
    usedTokens: number;
    maxTokens: number;
  } | null;
  sessionCost: string | null;
  /** Whether this surface includes its own title. */
  showTitle: boolean;
  refreshable: boolean;
}

/**
 * The composer ring opens the current window and its available composition categories.
 */
export function ContextWindowDetails({
  serverId,
  agentId,
  context,
  sessionCost,
  showTitle,
  refreshable,
}: ContextWindowDetailsProps) {
  const usage = useAgentUsage(serverId, agentId);
  return (
    <UsageDetailsPopup>
      <ContextUsageDetails
        serverId={serverId}
        agentId={agentId}
        context={context}
        sessionCost={sessionCost}
        showTitle={showTitle}
      />
      <AgentUsage serverId={serverId} agentId={agentId} refreshable={refreshable} view={usage} />
    </UsageDetailsPopup>
  );
}
