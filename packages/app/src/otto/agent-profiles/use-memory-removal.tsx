import { createContext, useCallback, useContext, useState } from "react";
import type { AgentProfile } from "@getpaseo/protocol/messages";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useFetchQuery } from "@/data/query";
import { useToast } from "@/contexts/toast-context";
import { toErrorMessage } from "@/utils/error-messages";
import { MemoryRemoval } from "./memory-removal";
import type { AgentProfileListUpdater } from "@/agent-profiles/internal/profile-write-queue";

export const ProfileLessonCounts = createContext<Record<string, number> | undefined>(undefined);
export function useLessonLabel(profileId: string) {
  const count = useContext(ProfileLessonCounts)?.[profileId];
  if (!count) return "";
  return count === 1 ? "1 lesson" : count + " lessons";
}

export function useProfileLessonCounts(serverId: string, connected: boolean) {
  const supported = useHostFeature(serverId, "ottoProfileMemory");
  const client = useHostRuntimeClient(serverId);
  return useFetchQuery({
    dataShape: "value",
    queryKey: ["ottoProfileMemoryCounts", serverId],
    enabled: supported && connected && !!client,
    staleTimeMs: 0,
    retry: false,
    queryFn: async () => {
      if (!client) throw new Error("Host disconnected.");
      return client.profileMemoryCounts();
    },
  });
}

// All deletion surfaces inspect the host first. A lookup failure leaves the roster intact.
export function useMemoryRemoval(
  serverId: string | null,
  profiles: AgentProfile[] | null | undefined,
  mutateProfiles: (updater: AgentProfileListUpdater) => Promise<AgentProfile[] | null>,
  onRemoved: (id: string) => void,
) {
  const supported = useHostFeature(serverId, "ottoProfileMemory");
  const client = useHostRuntimeClient(serverId ?? "");
  const toast = useToast();
  const [removal, setRemoval] = useState<{ profile: AgentProfile; count: number } | null>(null);
  const close = useCallback(() => setRemoval(null), []);
  const inspect = useCallback(
    async (profile: AgentProfile) => {
      if (!supported) return false;
      try {
        if (!client) throw new Error("Reconnect to this host first.");
        const view = await client.profileMemory({ kind: "view", profileId: profile.id });
        if (!view.entries.length) return false;
        setRemoval({ profile, count: view.entries.length });
      } catch (error) {
        toast.error(toErrorMessage(error));
      }
      return true;
    },
    [supported, client, toast],
  );
  const finish = useCallback(async () => {
    if (!removal) return;
    const id = removal.profile.id;
    const next = await mutateProfiles((current) => {
      if (JSON.stringify(current.find((p) => p.id === id)) !== JSON.stringify(removal.profile))
        throw new Error("Profile roster changed.");
      return current.filter((p) => p.id !== id);
    });
    if (next === null) throw new Error("Reconnect to this host first.");
    onRemoved(id);
  }, [mutateProfiles, removal, onRemoved]);
  return {
    inspect,
    element:
      removal && profiles && serverId ? (
        <MemoryRemoval
          hostId={serverId}
          profile={removal.profile}
          count={removal.count}
          profiles={profiles}
          remove={finish}
          close={close}
        />
      ) : null,
  };
}
