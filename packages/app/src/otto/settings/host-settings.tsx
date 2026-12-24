import { useCallback, useMemo } from "react";
import { useRouter } from "expo-router";
import {
  SettingsDetailHeader,
  SettingsCard,
  SettingsDetailRow,
  SettingsSection,
} from "@/components/settings";
import { PluginSettingsContent } from "@/plugins/settings";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes";
import type { HostSectionSlug } from "@/utils/host-routes";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { HostScreen } from "./host-screens";

function FeatureRow({ serverId, screen }: { serverId: string; screen: HostScreen }) {
  const router = useRouter();
  const compact = useIsCompactFormFactor();
  const open = useCallback(() => {
    const route = buildPluginSettingsRoute(serverId, screen.pluginId, screen.screenId);
    if (compact) router.push(route);
    else router.replace(route);
  }, [compact, router, serverId, screen]);
  return (
    <SettingsDetailRow
      label={screen.title}
      hint={screen.hint}
      onPress={open}
      testID={"settings-feature-" + screen.screenId}
    />
  );
}

function RegisteredForm({ serverId, screen }: { serverId: string; screen: HostScreen }) {
  return (
    <PluginSettingsContent
      key={JSON.stringify([serverId, screen.pluginId, screen.screenId])}
      serverId={serverId}
      pluginId={screen.pluginId}
      screenId={screen.screenId}
      standalone
    />
  );
}

interface HostSectionProps {
  serverId: string;
  section: HostSectionSlug;
  screens: readonly HostScreen[];
}

export function InlineHostSettings({ serverId, section, screens }: HostSectionProps) {
  return screens
    .filter((screen) => screen.section === section && screen.inline)
    .map((screen) => <RegisteredForm key={screen.screenId} serverId={serverId} screen={screen} />);
}

export function HostSettingsLinks({ serverId, section, screens }: HostSectionProps) {
  const groups = new Map<string, HostScreen[]>();
  for (const screen of screens) {
    if (screen.section !== section || !screen.group) continue;
    const group = groups.get(screen.group) ?? [];
    group.push(screen);
    groups.set(screen.group, group);
  }
  return (
    <>
      {Array.from(groups, ([title, entries]) => (
        <SettingsSection key={title} title={title}>
          <SettingsCard>
            {entries.map((screen) => (
              <FeatureRow key={screen.screenId} screen={screen} serverId={serverId} />
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}
    </>
  );
}

export function HostSettingsForm({
  serverId,
  screen,
  parentTitle,
  onBack,
}: {
  serverId: string;
  screen: HostScreen;
  parentTitle: string;
  onBack: () => void;
}) {
  const label = screen.providerId ? screen.title : parentTitle;
  const parent = useMemo(
    () => ({ label, accessibilityLabel: label, onPress: onBack, testID: "settings-feature-back" }),
    [label, onBack],
  );
  return (
    <>
      {!screen.root ? (
        <SettingsDetailHeader
          parent={parent}
          title={screen.providerId ? "Connections" : screen.title}
          titleTestID="settings-feature-title"
        />
      ) : null}
      <RegisteredForm serverId={serverId} screen={screen} />
    </>
  );
}
