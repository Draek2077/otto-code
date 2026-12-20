import { Redirect, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { LazySettingsScreen } from "@/screens/lazy-settings-screen";
import {
  buildClientHostSettingsRoute,
  buildSettingsHostSectionRoute,
  isHostSectionSlug,
  normalizeHostSectionSlug,
} from "@/utils/host-routes";

export default function SettingsHostSectionRoute() {
  const params = useLocalSearchParams<{
    serverId?: string;
    hostSection?: string;
    feature?: string;
  }>();
  const serverId = typeof params.serverId === "string" ? params.serverId.trim() : "";
  const rawSection = typeof params.hostSection === "string" ? params.hostSection : "";
  const normalized = normalizeHostSectionSlug(rawSection);
  const section = normalized ?? "daemon";
  // OTTO(settings): a detail stays in its owning host category.
  const feature = typeof params.feature === "string" ? params.feature : undefined;
  const view = useMemo(
    () => ({ kind: "host" as const, serverId, section, feature }),
    [serverId, section, feature],
  );

  if (rawSection === "connections" && serverId) {
    return <Redirect href={buildClientHostSettingsRoute(serverId)} />;
  }

  if (normalized && !isHostSectionSlug(rawSection) && serverId) {
    return <Redirect href={buildSettingsHostSectionRoute(serverId, normalized)} />;
  }

  return (
    <HostRouteBootstrapBoundary>
      <LazySettingsScreen view={view} />
    </HostRouteBootstrapBoundary>
  );
}
