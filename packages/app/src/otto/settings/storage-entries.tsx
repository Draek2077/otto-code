import { useCallback } from "react";
import { router } from "expo-router";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { useInstalledPlugin } from "@/plugins/registry";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes";
import { useHostFeature } from "@/runtime/host-features";

export const storageEntries = [
  {
    id: "artifacts",
    feature: "ottoArtifacts",
    label: "Artifacts storage",
    hint: "Choose the host default and project overrides for new artifacts.",
    action: "Configure Artifacts",
  },
  {
    id: "workflows",
    feature: "ottoWorkflows",
    label: "Workflow storage",
    hint: "Choose the host default and project overrides for new workflow documents.",
    action: "Configure Workflows",
  },
  {
    id: "schedules",
    feature: "scheduleTargets",
    label: "Schedules storage",
    hint: "Choose the host default for new schedules. Set overrides in Project Settings.",
    action: "Configure Schedules",
  },
] as const;

function StorageEntry({
  serverId,
  entry,
}: {
  serverId: string;
  entry: (typeof storageEntries)[number];
}) {
  const pluginId = `otto-${entry.id}`;
  const plugin = useInstalledPlugin(serverId, pluginId);
  const available = useHostFeature(serverId, entry.feature);
  const open = useCallback(
    () => router.push(buildPluginSettingsRoute(serverId, pluginId, entry.id)),
    [serverId, pluginId, entry.id],
  );
  if (!available || !plugin?.settingsScreens.some((screen) => screen.id === entry.id)) return null;
  return (
    <SettingsCard>
      <SettingsRow label={entry.label} hint={entry.hint}>
        <Button variant="outline" size="sm" onPress={open}>
          {entry.action}
        </Button>
      </SettingsRow>
    </SettingsCard>
  );
}

// Built-ins aren't listed in the installed-plugin menu that normally links to settings.
export function StorageSettingsEntries({ serverId }: { serverId: string }) {
  const supported = useHostFeature(serverId, "pluginSettings");
  if (!supported) return null;
  return (
    <>
      {storageEntries.map((entry) => (
        <StorageEntry key={entry.id} serverId={serverId} entry={entry} />
      ))}
    </>
  );
}
