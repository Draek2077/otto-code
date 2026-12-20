import { useMemo } from "react";

import { Redirect, useLocalSearchParams } from "expo-router";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes"; // OTTO(settings): preserve links to individual screens.
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { LazySettingsScreen } from "@/screens/lazy-settings-screen";

/** An installed plugin's page. A settings tab chosen on it arrives as `screenId`. */
export default function PluginPageRoute() {
  const { serverId, pluginId, screenId, setting } = useLocalSearchParams<{
    setting?: string;
    serverId: string;
    pluginId: string;
    screenId?: string;
  }>();
  const view = useMemo(
    () => ({ kind: "plugin" as const, serverId, pluginId, screenId }),
    [serverId, pluginId, screenId],
  );
  if (screenId) {
    const target = buildPluginSettingsRoute(serverId, pluginId, screenId, setting);
    if ("hostSection" in target.params) return <Redirect href={target} />;
  }
  return (
    <HostRouteBootstrapBoundary>
      <LazySettingsScreen view={view} />
    </HostRouteBootstrapBoundary>
  );
}
