import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { getLastWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useSessionStore } from "@/stores/session-store";
import { parseHostWorkspaceRouteFromPathname } from "@/utils/host-routes";
import { selectWorkspace } from "@/stores/session-store-hooks/selectors";
import { ottoScreenContext } from "./screen-context";

export function withOttoScreenContext(
  plugin: { id: string; serverId: string },
  input: PluginOpenScreenInput,
  pathname?: string,
): PluginOpenScreenInput {
  return ottoScreenContext(plugin, input, {
    active: pathname ? parseHostWorkspaceRouteFromPathname(pathname) : null,
    last: getLastWorkspaceSelection(),
    lookupWorkspace(serverId, workspaceId) {
      const workspace = selectWorkspace(useSessionStore.getState(), serverId, workspaceId);
      return workspace && !workspace.archivingAt ? workspace : null;
    },
  });
}
