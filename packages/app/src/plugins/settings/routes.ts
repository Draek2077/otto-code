import { hostScreen } from "@/otto/settings/host-screens"; // OTTO(settings)

export function buildPluginSettingsRoute(
  serverId: string,
  pluginId: string,
  screenId: string,
  setting?: string,
) {
  const target = setting ? { setting } : {};
  const screen = hostScreen(pluginId, screenId);
  if (screen) {
    return {
      pathname: "/settings/hosts/[serverId]/[hostSection]" as const,
      params: {
        serverId,
        ...target,
        hostSection: screen.section,
        ...(screen.root ? {} : { feature: screen.screenId }),
      },
    };
  }
  return {
    pathname: "/settings/hosts/[serverId]/plugins/[pluginId]/[screenId]" as const,
    params: { serverId, pluginId, screenId, ...target },
  };
}
