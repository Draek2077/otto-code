import { useQueryClient } from "@tanstack/react-query";
import { readChatContextUsage } from "@getpaseo/plugin/otto/context-usage";
import { useFetchQuery } from "@/data/query";
import { useSessionStore } from "@/stores/session-store";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";

/** Mounted by the open popup only. Menu measurement remounts share the in-flight read. */
export function useContextUsageDetails(serverId: string, agentId: string) {
  const cache = useQueryClient();
  // COMPAT(ottoContextUsage): added v0.10.0; remove after 2027-05-25 when host floor >= v0.10.0.
  const supported = useHostFeature(serverId, "ottoContextUsage");
  const connected = useHostRuntimeIsConnected(serverId);
  const retained = useRetainedPanelActive();
  const visible = useAppVisible();
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const model = useSessionStore(
    (state) =>
      (
        state.sessions[serverId]?.agentDetails.get(agentId) ??
        state.sessions[serverId]?.agents.get(agentId)
      )?.model,
  );
  const active = supported && connected && retained && visible && Boolean(client);
  const query = useFetchQuery({
    dataShape: "value",
    queryKey: ["ottoContextUsage", serverId, agentId, model],
    enabled: active,
    staleTimeMs: 1000,
    gcTime: 60_000,
    retry: false,
    refetchInterval: active ? 10000 : false,
    // A one-second read cache survives the menu's measuring-to-placed remount.
    queryFn: () =>
      cache.fetchQuery({
        queryKey: ["ottoContextUsageRead", serverId, agentId, model],
        staleTime: 1000,
        gcTime: 60_000,
        retry: false,
        queryFn: async () => {
          if (!client) throw new Error("Host unavailable");
          const reply = readChatContextUsage.output.parse(
            await client.invokePluginRpc("otto-project-knowledge", readChatContextUsage.name, {
              hostId: serverId,
              agentId,
            }),
          );
          if (!reply.ok) throw new Error(reply.error.message);
          return reply.value;
        },
      }),
  });
  return { supported, connected, query };
}
