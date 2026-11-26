import {
  ContextUsageReportSchema,
  readChatContextUsage,
  inspectProviderContextUsage,
  type ContextUsageReport,
  type ContextTokenStatistics,
} from "@getpaseo/plugin/otto/context-usage";
import type { ManagedAgent } from "../../agent/agent-manager.js";
import type { AgentSession } from "../../agent/agent-sdk-types.js";

interface UsagePorts {
  hostId: string;
  agents: {
    getAgent(id: string):
      | (Pick<ManagedAgent, "provider" | "internal" | "lastUsage"> & {
          session: Pick<
            AgentSession,
            "id" | "ottoContextSessionId" | "ottoReadContextUsage"
          > | null;
        })
      | null;
  };
  providerOwner(providerId: string, method: string): string | undefined;
  invoke(pluginId: string, method: string, input: unknown): Promise<unknown>;
}

type UsageAgent = NonNullable<ReturnType<UsagePorts["agents"]["getAgent"]>>;
function validCount(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function reportedUsage(latest: ManagedAgent["lastUsage"]): ContextUsageReport {
  const statistics: ContextTokenStatistics = {};
  for (const key of [
    "inputTokens",
    "cachedInputTokens",
    "cacheCreationInputTokens",
    "outputTokens",
    "reasoningOutputTokens",
  ] as const) {
    const count = validCount(latest?.[key]);
    if (count !== undefined) statistics[key] = count;
  }
  const max = validCount(latest?.contextWindowMaxTokens);
  return {
    capturedAt: new Date().toISOString(),
    usedTokens: validCount(latest?.contextWindowUsedTokens),
    maxTokens: max && max > 0 ? max : undefined,
    totalSource: "reported",
    statistics,
  };
}
async function inspectUsage(ports: UsagePorts, agent: UsageAgent) {
  if (agent.session?.ottoReadContextUsage) return agent.session.ottoReadContextUsage();
  if (!agent.session) return null;
  const owner = ports.providerOwner(agent.provider, inspectProviderContextUsage.name);
  const sessionId = agent.session.ottoContextSessionId ?? agent.session.id;
  if (!owner || !sessionId) return null;
  const result = inspectProviderContextUsage.output.parse(
    await ports.invoke(owner, inspectProviderContextUsage.name, {
      providerId: agent.provider,
      sessionId,
    }),
  );
  if (!result.ok) throw new Error("The provider could not read this chat's context usage.");
  return result.value;
}

export function contextUsageHost(ports: UsagePorts) {
  return (method: string, inputValue: unknown): Promise<unknown> | undefined => {
    if (method !== readChatContextUsage.name) return;
    return read(inputValue);
  };
  async function read(value: unknown) {
    try {
      const input = readChatContextUsage.input.parse(value);
      if (input.hostId !== ports.hostId) throw new Error("Select this chat's owning host.");
      // getAgent is a snapshot read. In particular, do not use ensureAgentLoaded here.
      const agent = ports.agents.getAgent(input.agentId);
      if (!agent || agent.internal) throw new Error("This chat has no available live usage.");
      const detailed = await inspectUsage(ports, agent);
      const basic = reportedUsage(agent.lastUsage);
      const report = ContextUsageReportSchema.parse(
        detailed ? { ...detailed, statistics: detailed.statistics ?? basic.statistics } : basic,
      );
      return { ok: true as const, value: report };
    } catch {
      return {
        ok: false as const,
        error: {
          code: "unavailable" as const,
          message: "Unable to read context details from this chat's host. Try again.",
        },
      };
    }
  }
}
