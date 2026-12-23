import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import type { UseAppSettingsReturn } from "@/hooks/use-settings";
import type { TabOrientation } from "./tab-preferences";

export function TabOrientationRow({
  value,
  updateSettings,
}: {
  value: TabOrientation;
  updateSettings: UseAppSettingsReturn["updateSettings"];
}) {
  const { t } = useTranslation();
  const options = useMemo<SegmentedControlOption<TabOrientation>[]>(
    () => [
      {
        value: "horizontal",
        label: t("settings.appearance.layout.tabOrientation.horizontal"),
        testID: "settings-tabs-horizontal",
      },
      {
        value: "vertical",
        label: t("settings.appearance.layout.tabOrientation.vertical"),
        testID: "settings-tabs-vertical",
      },
    ],
    [t],
  );
  const change = useCallback(
    (defaultTabOrientation: TabOrientation) => {
      void updateSettings({ defaultTabOrientation });
    },
    [updateSettings],
  );
  return (
    <SettingsRow
      label={t("settings.appearance.layout.tabOrientation.label")}
      hint={t("settings.appearance.layout.tabOrientation.hint")}
    >
      <SegmentedControl
        testID="settings-default-tab-orientation"
        value={value}
        options={options}
        onValueChange={change}
      />
    </SettingsRow>
  );
}
