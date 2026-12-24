import { useMemo } from "react";
import { useIsFocused } from "expo-router/react-navigation";
import { useInstalledPlugin } from "@/plugins/registry";
import { PluginInstallationProvider } from "@/plugins/installation-provider";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { BitbucketConnectionSettings } from "./settings";
import { BitbucketAvailable } from "./bridge";
import { useSessionStore } from "@/stores/session-store";
import { projectUsesBitbucket } from "./project-usage";
export function OttoBitbucketProjectSettings({
  serverId,
  projectId,
}: {
  serverId: string;
  projectId: string;
}) {
  const plugin = useInstalledPlugin(serverId, "otto-integrations");
  const visible = useAppVisible(),
    retained = useRetainedPanelActive();
  const focused = useIsFocused();
  const projectKey = useSessionStore(
    (state) => state.sessions[serverId]?.projects.get(projectId)?.projectKey,
  );
  const workspaces = useSessionStore((state) => state.sessions[serverId]?.workspaces);
  const usesBitbucket = useMemo(
    () => projectUsesBitbucket(projectId, projectKey, workspaces?.values() ?? []),
    [projectId, projectKey, workspaces],
  );
  // Returning from Workspaces should pick up newly configured connections.
  if (!plugin || !usesBitbucket || !focused) return null;
  return (
    <BitbucketAvailable hostId={serverId}>
      <PluginInstallationProvider plugin={plugin}>
        <BitbucketConnectionSettings
          key={`${serverId}:${projectId}`}
          hostId={serverId}
          projectId={projectId}
          active={visible && retained}
        />
      </PluginInstallationProvider>
    </BitbucketAvailable>
  );
}
