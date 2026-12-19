import { SettingsLabel } from "@/otto/settings/search-target"; // OTTO(settings-search)
import { DiffPresentationSettings } from "@/otto/diff/preferences"; // OTTO(structural-diff)
import { DiffPreviewSettings } from "@/otto/diff/preview"; // OTTO(structural-diff)
import { OttoEditorPreferences } from "@/otto/editor/settings/device";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { Switch } from "@/components/ui/switch";
import { useAppSettings } from "@/hooks/use-settings";
import { settingsStyles } from "@/styles/settings";
import { SettingsSection } from "@/components/settings/headings/settings-section";

export function EditorSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const handleChange = useCallback(
    (vimKeybindings: boolean) => void updateSettings({ vimKeybindings }),
    [updateSettings],
  );
  // OTTO(editor): preserve Paseo's immediate Vim switch; owned explicit-save
  // preferences never resubmit a stale value for this independent control.
  return (
    <>
      <SettingsSection title={t("settings.editor.title")}>
        <View style={settingsStyles.card}>
          <View style={settingsStyles.row}>
            <View style={settingsStyles.rowContent}>
              <SettingsLabel style={settingsStyles.rowTitle}>
                {t("settings.editor.vimKeybindings")}
              </SettingsLabel>
              <Text style={settingsStyles.rowHint}>{t("settings.editor.vimHint")}</Text>
            </View>
            <Switch
              value={settings.vimKeybindings}
              onValueChange={handleChange}
              accessibilityLabel={t("settings.editor.vimKeybindings")}
              testID="vim-keybindings-toggle"
            />
          </View>
        </View>
      </SettingsSection>
      <OttoEditorPreferences />
      <DiffPresentationSettings />
      <DiffPreviewSettings />
      {/* OTTO(structural-diff) */}
    </>
  );
}
