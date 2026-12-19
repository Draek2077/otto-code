import { useCallback, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/data/query-client";
import { useAppSettings, type AppSettingsUpdate } from "@/hooks/use-settings";
import {
  SettingsSection,
  SettingsCard,
  SettingsSwitch,
  SettingsSelect,
  SettingsRow,
} from "@/components/settings";
import { Alert } from "@/components/ui/alert";
import {
  visualizerEnabled,
  visualizerSwitchEnabled,
  visualizerSwitchPatch,
  type VisualizerPreferences,
  type VisualizerSwitchKey,
} from "./preferences";
const panels: Array<{ key: VisualizerSwitchKey; label: string }> = [
  { key: "visualizerPanelTimeline", label: "Timeline" },
  { key: "visualizerPanelFileAttention", label: "File activity" },
  { key: "visualizerPanelCostOverlay", label: "Reported cost" },
  { key: "visualizerPanelFailures", label: "Tool failures" },
  { key: "visualizerPanelStats", label: "Node statistics" },
];
const rendering: Array<{ key: VisualizerSwitchKey; label: string }> = [
  { key: "visualizerShowFps", label: "FPS meter" },
  { key: "visualizerRenderNodeGlow", label: "Node glow" },
  { key: "visualizerRenderBloom", label: "Bloom" },
  { key: "visualizerRenderStars", label: "Background stars" },
  { key: "visualizerRenderBackdrop", label: "Backdrop" },
  { key: "visualizerHudHidden", label: "Hide graph controls" },
];
const qualityOptions = ["performance", "balanced", "sharp", "native"].map((value) => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));
const shapes = ["circle", "square", "hexagon", "octagon"].map((value) => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));
const context = [
  { value: "ring", label: "Ring" },
  { value: "bar", label: "Bar" },
];
const volumes = Array.from({ length: 11 }, (_, index) => ({
  value: String(index * 10),
  label: `${index * 10}%`,
}));
const pipSizes = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
];
function PreferenceSwitch({
  field,
  label,
  value,
  save,
}: {
  field: VisualizerSwitchKey;
  label: string;
  value: boolean;
  save(patch: Partial<VisualizerPreferences>): void;
}) {
  const change = useCallback(
    (enabled: boolean) => save(visualizerSwitchPatch(field, enabled)),
    [field, save],
  );
  return <SettingsSwitch label={label} value={value} onValueChange={change} />;
}
function Fields() {
  const { settings, updateSettings, isLoading } = useAppSettings();
  const [error, setError] = useState("");
  const save = useCallback(
    (patch: AppSettingsUpdate) => {
      setError("");
      void updateSettings(patch).catch(() =>
        setError("The Visualizer preference could not be saved. Try the selection again."),
      );
    },
    [updateSettings],
  );
  const changeEnabled = useCallback(
    (value: boolean) =>
      save((current) => ({
        featureEnabled: { ...current.featureEnabled, visualizer: value },
      })),
    [save],
  );
  if (isLoading) return null;
  const enabled = visualizerEnabled(settings);
  return (
    <>
      <SettingsSection title="Availability">
        <SettingsCard>
          <SettingsSwitch
            label="Enable Visualizer"
            hint="Turning this off hides graph actions and pauses the graph on this device. Your tabs and preferences are kept."
            value={enabled}
            onValueChange={changeEnabled}
          />
        </SettingsCard>
      </SettingsSection>
      {error ? <Alert variant="error" description={error} /> : null}
      {enabled ? <GraphFields settings={settings} save={save} /> : null}
    </>
  );
}
function GraphFields({
  settings,
  save,
}: {
  settings: VisualizerPreferences;
  save(patch: Partial<VisualizerPreferences>): void;
}) {
  const quality = useCallback(
    (value: string) => {
      if (
        value === "performance" ||
        value === "balanced" ||
        value === "sharp" ||
        value === "native"
      )
        save({ visualizerRenderQuality: value });
    },
    [save],
  );
  const shape = useCallback(
    (value: string) => {
      if (value === "circle" || value === "square" || value === "hexagon" || value === "octagon")
        save({ visualizerNodeShape: value });
    },
    [save],
  );
  const occupancy = useCallback(
    (value: string) => {
      if (value === "ring" || value === "bar") save({ visualizerContextDisplay: value });
    },
    [save],
  );
  const volume = useCallback(
    (value: string) => save({ visualizerSoundVolume: Number(value) }),
    [save],
  );
  const pipSize = useCallback(
    (value: string) => {
      if (value === "small" || value === "medium") save({ visualizerPipSize: value });
    },
    [save],
  );
  return (
    <>
      <SettingsSection
        title="Rendering"
        info="Device preferences for the session graph, picture in picture and chat background."
      >
        <SettingsCard>
          <SettingsSelect
            label="Sharpness"
            hint="Higher quality uses a larger canvas. Performance limits display density to 1×."
            value={settings.visualizerRenderQuality}
            options={qualityOptions}
            onValueChange={quality}
          />
          <SettingsSelect
            label="Node shape"
            value={settings.visualizerNodeShape}
            options={shapes}
            onValueChange={shape}
          />
          <SettingsSelect
            label="Context readout"
            hint="Show context usage around the main node as a ring or below it as a bar."
            value={settings.visualizerContextDisplay}
            options={context}
            onValueChange={occupancy}
          />
          {rendering.map((item) => (
            <PreferenceSwitch
              key={item.key}
              field={item.key}
              label={item.label}
              value={settings[item.key]}
              save={save}
            />
          ))}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Panels">
        <SettingsCard>
          <SettingsSelect
            label="Picture-in-picture size"
            value={settings.visualizerPipSize}
            options={pipSizes}
            onValueChange={pipSize}
          />
          {panels.map((item) => (
            <PreferenceSwitch
              key={item.key}
              field={item.key}
              label={item.label}
              value={visualizerSwitchEnabled(settings, item.key)}
              save={save}
            />
          ))}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Sound">
        <SettingsCard>
          <PreferenceSwitch
            field="visualizerSoundMuted"
            label="Mute graph effects"
            value={settings.visualizerSoundMuted}
            save={save}
          />
          <SettingsSelect
            label="Graph effects volume"
            value={String(settings.visualizerSoundVolume)}
            options={volumes}
            onValueChange={volume}
          />
          <SettingsRow
            label="Activity voice cues"
            hint="Speech settings control spoken activity and replies independently of the graph. The Visualizer does not start another voice queue."
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
export function VisualizerSettings() {
  return (
    <QueryClientProvider client={queryClient}>
      <Fields />
    </QueryClientProvider>
  );
}
