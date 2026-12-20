import { DiffPresentationSettings } from "@/otto/diff/preferences"; // OTTO(structural-diff)
import { DiffPreviewSettings } from "@/otto/diff/preview"; // OTTO(structural-diff)
import { OttoEditorPreferences } from "@/otto/editor/settings/device";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { useAppSettings } from "@/hooks/use-settings";

export function EditorSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const handleChange = useCallback(
    (vimKeybindings: boolean) => void updateSettings({ vimKeybindings }),
    [updateSettings],
  );
  return (
    <>
      <SettingsSection title={t("settings.editor.title")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.editor.vimKeybindings")}
            hint={t("settings.editor.vimHint")}
          >
            <Switch
              value={settings.vimKeybindings}
              onValueChange={handleChange}
              accessibilityLabel={t("settings.editor.vimKeybindings")}
              testID="vim-keybindings-toggle"
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <OttoEditorPreferences />
      <DiffPresentationSettings />
      <DiffPreviewSettings />
    </>
  );
}
