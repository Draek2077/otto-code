import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { DiffViewer } from "@/components/diff-viewer";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { SelectField } from "@/components/ui/select-field";
import { useChangesPreferences } from "@/hooks/use-changes-preferences";
import { buildLineDiff } from "@/utils/tool-call-parsers";
import { DiffPresentationSelect } from "./preferences";
import { getStructuralDiffDemoScenario, STRUCTURAL_DIFF_DEMO_SCENARIOS } from "./preview-scenarios";
import type { DiffPresentation } from "./structural";

const sampleOptions = STRUCTURAL_DIFF_DEMO_SCENARIOS.map(({ id, label }) => ({
  id,
  value: id,
  label,
}));

export function DiffPreviewSettings() {
  const { preferences, updatePreferences, isLoading } = useChangesPreferences();
  const setPresentation = useCallback(
    (presentation: DiffPresentation) => void updatePreferences({ presentation }),
    [updatePreferences],
  );
  const [scenario, setScenario] = useState("small-edit");
  const sample = getStructuralDiffDemoScenario(scenario);
  const lines = useMemo(() => buildLineDiff(sample.before, sample.after), [sample]);
  const source = useMemo(
    () => ({ filePath: sample.filePath, beforeSource: sample.before, afterSource: sample.after }),
    [sample],
  );

  return (
    <SettingsSection title="Diffs">
      <SettingsCard testID="diff-settings">
        <SettingsRow label="Default diff presentation">
          <DiffPresentationSelect
            value={preferences.presentation}
            onChange={setPresentation}
            disabled={isLoading}
          />
        </SettingsRow>
        <SettingsRow label="Diff preview" hint={sample.description}>
          <SelectField
            label="Sample diff"
            placeholder="Choose a sample"
            emptyText="No samples"
            triggerTestID="diff-preview-scenario"
            selectedDisplay={sampleOptions.find(({ id }) => id === scenario) ?? null}
            options={sampleOptions}
            value={scenario}
            onChange={setScenario}
            field={false}
            size="sm"
          />
        </SettingsRow>
        <View testID="diff-preview">
          <DiffViewer
            diffLines={lines}
            structuralSource={source}
            previewPresentation={preferences.presentation}
          />
        </View>
      </SettingsCard>
    </SettingsSection>
  );
}
