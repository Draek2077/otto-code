/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { queryClient } from "@/data/query-client";
import { APP_SETTINGS_KEY, loadAppSettingsFromStorage } from "@/hooks/use-settings";
import { en } from "@/i18n/resources/en";
import { useLaunchablePlugins } from "@/otto/ui/use-launchable-plugins";
import { buildSettingsSectionRoute, isSettingsSectionSlug } from "@/utils/host-routes";
import { VisualizerSettings as VisualizerSettingsBridge } from "./bridge";
// Import the controls under test up front so a cold Vitest transform cannot consume
// the DOM query timeout. Integration cases still render through the lazy bridge.
import { VisualizerSettings } from "./settings";
import { VisualizerSurface } from "./surface";
import { VisualizerGuest } from "./guest";
import { visualizerConfig } from "./config";
import { visualizerRenderScale } from "./preferences";
import { VisualizerWorkspaceButton, VisualizerWorkspaceMenuItems } from "./workspace-button";

// Keep the real settings rows, device query cache and persistence path. Substitute
// the native input primitives and guest so no renderer, host or session is needed.
vi.mock("@/components/ui/switch", () => ({
  Switch: ({
    accessibilityLabel,
    value,
    onValueChange,
  }: {
    accessibilityLabel: string;
    value: boolean;
    onValueChange(value: boolean): void;
  }) => {
    const toggle = React.useCallback(() => onValueChange(!value), [onValueChange, value]);
    return (
      <button
        type="button"
        role="switch"
        aria-label={accessibilityLabel}
        aria-checked={value}
        onClick={toggle}
      />
    );
  },
}));
vi.mock("@/components/ui/dropdown-trigger", () => ({
  DropdownTrigger: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <span>{accessibilityLabel}</span>
  ),
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: React.PropsWithChildren) => children,
  DropdownMenuContent: ({ children }: React.PropsWithChildren) => children,
  DropdownMenuItem: ({ children, onSelect }: React.PropsWithChildren<{ onSelect(): void }>) => (
    <button type="button" onClick={onSelect}>
      {children}
    </button>
  ),
}));
vi.mock("@/components/settings/headings/settings-info-tip", () => ({
  SettingsInfoTip: () => null,
}));
vi.mock("./use-renderer-visible", () => ({ useVisualizerRendererVisible: () => true }));
vi.mock("./toolbar", () => ({ VisualizerToolbar: () => <div>Graph toolbar</div> }));
vi.mock("./guest", () => ({ VisualizerGuest: vi.fn(() => <div>Live graph</div>) }));
vi.mock("./actions", () => ({ openVisualizerPlacement: vi.fn() }));
vi.mock("@/plugins/registry", () => {
  const installed = [{ id: "otto-visualizer" }, { id: "other" }];
  return {
    useInstalledPlugins: () => installed,
    useInstalledPlugin: (_host: string, id: string) => installed.find((plugin) => plugin.id === id),
  };
});
vi.mock("@/stores/workspace-layout-store", () => ({ useWorkspaceLayoutStore: () => false }));
vi.mock("@/contexts/toast-context", () => ({ useToast: () => ({}) }));
vi.mock("@/components/ui/pane-content-toolbar", () => ({
  ToolbarButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));

function LaunchActions() {
  const plugins = useLaunchablePlugins();
  return (
    <>
      <div>{plugins.map((plugin) => plugin.id).join(",")}</div>
      <VisualizerWorkspaceButton serverId="host" workspaceId="fixture" />
      <VisualizerWorkspaceMenuItems serverId="host" workspaceId="fixture" />
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.mocked(VisualizerGuest).mockClear();
});
afterEach(async () => {
  cleanup();
  queryClient.clear();
  await AsyncStorage.removeItem(APP_SETTINGS_KEY);
  vi.unstubAllGlobals();
});

it("accepts Visualizer as a device settings section without a host", () => {
  expect(isSettingsSectionSlug("visualizer")).toBe(true);
  expect(buildSettingsSectionRoute("visualizer")).toBe("/settings/visualizer");
  expect(en.settings.sections.visualizer).toBe("Visualizer");
});

it("removes only Visualizer launch actions and restores the saved open placement when enabled", async () => {
  await AsyncStorage.setItem(APP_SETTINGS_KEY, JSON.stringify({ visualizerPipOpen: true }));
  render(
    <QueryClientProvider client={queryClient}>
      <VisualizerSettingsBridge />
      <LaunchActions />
    </QueryClientProvider>,
  );
  const toggle = await screen.findByRole("switch", { name: "Enable Visualizer", checked: true });
  expect(screen.getAllByText("Close Visualizer")).toHaveLength(2);
  fireEvent.click(toggle);
  await screen.findByText("other");
  expect(screen.queryByText("Close Visualizer")).toBeNull();
  expect(screen.queryByText("Open Visualizer")).toBeNull();
  await expectPipStillSaved({ enabled: false });
  fireEvent.click(screen.getByRole("switch", { name: "Enable Visualizer", checked: false }));
  await screen.findByText("otto-visualizer,other");
  expect(screen.getAllByText("Close Visualizer")).toHaveLength(2);
  await expectPipStillSaved({ enabled: true });
});

async function expectPipStillSaved({ enabled }: { enabled: boolean }) {
  await waitFor(async () => {
    expect(JSON.parse((await AsyncStorage.getItem(APP_SETTINGS_KEY))!)).toMatchObject({
      visualizerPipOpen: true,
      featureEnabled: { visualizer: enabled },
    });
  });
}

it("respects an existing off choice and suspends a retained tab without losing other preferences", async () => {
  const existing = {
    featureEnabled: { visualizer: false, contextManagement: false },
    visualizerNodeShape: "octagon",
    visualizerSoundVolume: 0,
    visualizerPipX: 0.125,
    theme: "dark",
  };
  await AsyncStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(existing));
  render(
    <QueryClientProvider client={queryClient}>
      <VisualizerSettingsBridge />
      <VisualizerSurface serverId="host" workspaceId="fixture" placement="tab" active />
    </QueryClientProvider>,
  );
  const toggle = await screen.findByRole("switch", { name: "Enable Visualizer", checked: false });
  // A restored tab must wait for the stored switch before loading the guest.
  expect(VisualizerGuest).not.toHaveBeenCalled();
  expect(screen.getByText(/Visualizer is off/)).toBeTruthy();
  expect(screen.queryByText("Graph toolbar")).toBeNull();
  expect(screen.queryByText("Node glow")).toBeNull();
  fireEvent.click(toggle);
  await screen.findByText("Live graph");
  expect(screen.getByText("Node shape: Octagon")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Enable Visualizer", checked: true }));
  await waitFor(() => expect(screen.queryByText("Live graph")).toBeNull());
  expect(JSON.parse((await AsyncStorage.getItem(APP_SETTINGS_KEY))!)).toMatchObject(existing);
});

it("saves the rendering controls for all three placements through device settings", async () => {
  render(<VisualizerSettings />);
  await screen.findByRole("switch", { name: "Enable Visualizer", checked: true });
  fireEvent.click(screen.getByText("Native"));
  fireEvent.click(screen.getByText("Hexagon"));
  fireEvent.click(screen.getByText("Bar"));
  for (const name of ["FPS meter", "Node glow", "Bloom", "Background stars"]) {
    fireEvent.click(screen.getByRole("switch", { name }));
  }
  await screen.findByText("Sharpness: Native");
  const saved = await loadAppSettingsFromStorage();
  expect(visualizerRenderScale[saved.visualizerRenderQuality]).toBe(4);
  for (const placement of ["tab", "pip", "background"] as const) {
    expect(visualizerConfig(saved, placement).render).toMatchObject({
      nodeShape: "hexagon",
      contextDisplay: "bar",
      showFps: true,
      nodeGlow: false,
      bloom: true,
      stars: false,
    });
  }
});
