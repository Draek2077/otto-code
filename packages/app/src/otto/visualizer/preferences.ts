import { z } from "zod";

// Exact 0.9 device keys. This is persistence normalization, never a wire schema.
export const visualizerPreferenceDefaults = {
  featureEnabled: {} as { visualizer?: boolean },
  visualizerPanelTimeline: false,
  visualizerPanelFileAttention: false,
  visualizerPanelCostOverlay: false,
  visualizerPanelFailures: false,
  visualizerPanelStats: false,
  visualizerRenderBloom: false,
  visualizerRenderNodeGlow: true,
  visualizerRenderStars: true,
  visualizerRenderBackdrop: true,
  visualizerRenderQuality: "sharp" as "performance" | "balanced" | "sharp" | "native",
  visualizerShowFps: false,
  visualizerNodeShape: "circle" as "square" | "hexagon" | "octagon" | "circle",
  visualizerContextDisplay: "ring" as "ring" | "bar",
  visualizerSoundVolume: 50,
  visualizerSoundMuted: false,
  visualizerHudHidden: false,
  visualizerPipOpen: false,
  visualizerBackgroundOpen: false,
  visualizerSurface: "tab" as "tab" | "pip" | "background",
  visualizerPipSize: "small" as "small" | "medium",
  visualizerPipX: 1,
  visualizerPipY: 0,
};
export type VisualizerPreferences = typeof visualizerPreferenceDefaults;
export type VisualizerSwitchKey = {
  [Key in keyof VisualizerPreferences]: VisualizerPreferences[Key] extends boolean ? Key : never;
}[keyof VisualizerPreferences];

// The renderer has one right-hand panel. Keep its precedence for older settings
// that have multiple flags set, and resolve the next explicit selection in one write.
const sidePanelKeys: readonly VisualizerSwitchKey[] = [
  "visualizerPanelFileAttention",
  "visualizerPanelCostOverlay",
  "visualizerPanelFailures",
];
export function selectedVisualizerSidePanel(preferences: VisualizerPreferences) {
  return sidePanelKeys.find((key) => preferences[key]);
}
export function visualizerSwitchEnabled(
  preferences: VisualizerPreferences,
  field: VisualizerSwitchKey,
): boolean {
  return sidePanelKeys.includes(field)
    ? selectedVisualizerSidePanel(preferences) === field
    : preferences[field];
}
export function visualizerSwitchPatch(
  field: VisualizerSwitchKey,
  enabled: boolean,
): Partial<VisualizerPreferences> {
  if (!sidePanelKeys.includes(field)) return { [field]: enabled };
  return {
    visualizerPanelFileAttention: enabled && field === "visualizerPanelFileAttention",
    visualizerPanelCostOverlay: enabled && field === "visualizerPanelCostOverlay",
    visualizerPanelFailures: enabled && field === "visualizerPanelFailures",
  };
}

export function visualizerEnabled(preferences: VisualizerPreferences) {
  return preferences.featureEnabled.visualizer !== false;
}

export function visualizerPlacement(preferences: VisualizerPreferences) {
  if (!visualizerEnabled(preferences)) return null;
  // COMPAT(visualizerPlacement): added v0.10.0; remove conflict precedence after
  // 2027-05-10 when the supported floor no longer writes 0.9's independent flags.
  if (preferences.visualizerSurface === "background" && preferences.visualizerBackgroundOpen)
    return "background";
  if (preferences.visualizerPipOpen) return "pip";
  if (preferences.visualizerBackgroundOpen) return "background";
  return "tab";
}
export const visualizerStoredPreferences = {
  // Other 0.9 features share this object. Keep their choices when changing only the graph.
  featureEnabled: z
    .object({ visualizer: z.boolean().optional().catch(undefined) })
    .passthrough()
    .catch({}),
  visualizerPanelTimeline: z.boolean().catch(false),
  visualizerPanelFileAttention: z.boolean().catch(false),
  visualizerPanelCostOverlay: z.boolean().catch(false),
  visualizerPanelFailures: z.boolean().catch(false),
  visualizerPanelStats: z.boolean().catch(false),
  visualizerRenderBloom: z.boolean().catch(false),
  visualizerRenderNodeGlow: z.boolean().catch(true),
  visualizerRenderStars: z.boolean().catch(true),
  visualizerRenderBackdrop: z.boolean().catch(true),
  visualizerRenderQuality: z.enum(["performance", "balanced", "sharp", "native"]).catch("sharp"),
  visualizerShowFps: z.boolean().catch(false),
  visualizerNodeShape: z.enum(["square", "hexagon", "octagon", "circle"]).catch("circle"),
  visualizerContextDisplay: z.enum(["ring", "bar"]).catch("ring"),
  visualizerSoundVolume: z.number().finite().min(0).max(100).catch(50),
  visualizerSoundMuted: z.boolean().catch(false),
  visualizerHudHidden: z.boolean().catch(false),
  visualizerPipOpen: z.boolean().catch(false),
  visualizerBackgroundOpen: z.boolean().catch(false),
  visualizerSurface: z.enum(["tab", "pip", "background"]).catch("tab"),
  visualizerPipSize: z.enum(["small", "medium"]).catch("small"),
  visualizerPipX: z.number().finite().min(0).max(1).catch(1),
  visualizerPipY: z.number().finite().min(0).max(1).catch(0),
};
export const visualizerRenderScale = { performance: 1, balanced: 1.25, sharp: 1.5, native: 4 };
