/** @vitest-environment jsdom */
import React from "react";
import { AccessibilityInfo, UIManager } from "react-native";
import { SearchTarget, SettingsLabel } from "./search-target";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SettingsRow, SettingsCollapsibleRow } from "@/components/settings";
import { matchingSettings, settingsCatalog } from "./search-catalog";
import * as searchCatalog from "./search-catalog";
import { SettingsPage } from "./search";
import { HOST_SECTION_SLUGS, SETTINGS_SECTION_SLUGS } from "@/utils/host-routes";
import { i18n, loadLocale } from "@/i18n/i18next";
import SettingsIndexRoute from "@/app/settings";
import SettingsSectionRoute from "@/app/settings/[section]";
import SettingsHostRoute from "@/app/settings/hosts/[serverId]/[hostSection]";
import { visualizerPreferenceDefaults } from "../visualizer/preferences";

void i18n;
vi.mock("react-native-keyboard-controller", async () => ({
  KeyboardAwareScrollView: (await import("react-native")).ScrollView,
}));
vi.mock("lucide-react-native", async (original) => ({
  ...(await original<typeof import("lucide-react-native")>()),
  ...Object.fromEntries(
    "ArrowLeft Settings Palette Server Network Bot Boxes Gauge Keyboard Stethoscope Info Bell Shield Puzzle Plus FolderGit2 SquareTerminal Code2 Smartphone Sparkles Blocks Globe PanelLeft MessageSquare Waypoints ChevronRight Search X"
      .split(" ")
      .map((name) => [name, () => null]),
  ),
}));
const f = vi.hoisted(() => ({
  compact: false,
  native: false,
  desktop: false,
  recorder: false,
  connected: true,
  loading: false,
  addHost: vi.fn(),
  params: {} as Record<string, string>,
  plugins: [] as unknown[],
  features: new Set<string>(),
  hosts: [{ serverId: "test", label: "Test host" }],
  update: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  scroll: vi.fn(),
  settings: {} as Record<string, unknown>,
}));
vi.mock("@/constants/platform", async (original) => ({
  ...(await original<typeof import("@/constants/platform")>()),
  get isWeb() {
    return !f.native;
  },
  get isNative() {
    return f.native;
  },
}));
vi.mock("react-native", async (original) => ({
  ...(await original<typeof import("react-native")>()),
  findNodeHandle: () => 74,
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => f.params,
  useRouter: () => f,
  useNavigation: () => ({ dispatch: vi.fn() }),
  usePathname: () => "/settings",
  router: f,
  Redirect: ({ href }: { href: string }) => <span>{href}</span>,
}));
vi.mock("expo-router/react-navigation", () => ({
  useFocusEffect: () => {},
  usePreventRemove: () => {},
}));
vi.mock("@/screens/lazy-settings-screen", async () => {
  const { default: SettingsScreen } = await import("@/screens/settings-screen");
  const { ActionRegistryProvider } = await import("@/actions");
  const { KeybindingRegistryProvider } = await import("@/keyboard");
  const { createCoreRegistries } = await import("@/core-actions");
  const { scopes, actions, keybindings } = createCoreRegistries();
  const onContentLayout = vi.fn();
  return {
    LazySettingsScreen: ({ view }: Pick<React.ComponentProps<typeof SettingsScreen>, "view">) => (
      <ActionRegistryProvider actions={actions} scopes={scopes}>
        <KeybindingRegistryProvider keybindings={keybindings}>
          <SettingsScreen view={view} onContentLayout={onContentLayout} />
        </KeybindingRegistryProvider>
      </ActionRegistryProvider>
    ),
  };
});
vi.mock("@/hosts/add-host", () => ({ useAddHost: () => f.addHost }));
vi.mock("@/keyboard", async (original) => ({
  ...(await original<typeof import("@/keyboard")>()),
  useHardwareKeyboardPresent: () => !f.compact,
}));
vi.mock("@/plugins/shortcuts", () => ({ usePluginShortcutSections: () => [] }));
vi.mock("@/onboarding", () => ({ useOpenOnboarding: () => null }));
vi.mock("@/app/_layout", () => ({}));
vi.mock("@/components/host-route-bootstrap-boundary", () => ({
  HostRouteBootstrapBoundary: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/screens/startup-splash-screen", () => ({}));
vi.mock("@/constants/layout", async (original) => ({
  ...(await original<typeof import("@/constants/layout")>()),
  useIsCompactFormFactor: () => f.compact,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@/hooks/use-settings", () => ({
  useAppSettings: () => ({ settings: f.settings, isLoading: f.loading, updateSettings: f.update }),
}));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => f.hosts,
  getHostRuntimeStore: () => ({ getSnapshot: () => null, subscribe: () => () => {} }),
  useHostRuntimeIsConnected: () => f.connected,
}));
vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (id: string, feature: string) => id === "test" && f.features.has(feature),
}));
vi.mock("@/plugins/registry", () => ({ useInstalledPlugins: () => f.plugins }));
vi.mock("@/hooks/use-is-local-daemon", () => ({ useLocalDaemonServerId: () => null }));
vi.mock("@/stores/navigation-active-workspace-store", () => ({
  useLastWorkspaceSelection: () => null,
  navigateToLastWorkspace: vi.fn(),
}));
vi.mock("@/contexts/voice-context", () => ({ useVoiceAudioEngineOptional: () => null }));
vi.mock("@/utils/app-version", async (original) => ({
  ...(await original<typeof import("@/utils/app-version")>()),
  resolveAppVersion: () => "fixture",
}));
vi.mock("@/desktop/host", async (original) => ({
  ...(await original<typeof import("@/desktop/host")>()),
  isElectronRuntime: () => f.desktop,
  isElectronRuntimeMac: () => false,
}));
vi.mock("@/desktop/hooks/use-enable-built-in-daemon-option", () => ({
  useEnableBuiltInDaemonOption: () => ({ visible: false }),
}));
vi.mock("@/utils/desktop-window", async (original) => ({
  ...(await original<typeof import("@/utils/desktop-window")>()),
  WindowChromeRegion: ({ children }: React.PropsWithChildren) => children,
  WindowChromeSafeArea: () => null,
}));
vi.mock("@/components/desktop/titlebar-drag-surface", () => ({
  TitlebarDragSurface: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/devices", () => ({ PairDeviceHeaderAction: () => null }));
vi.mock("@/components/headers/back-header", () => ({ BackHeader: () => null }));
vi.mock("@/components/headers/menu-header", () => ({ MenuHeader: () => null }));
vi.mock("@/components/sidebar/sidebar-header-row", () => ({ SidebarHeaderRow: () => null }));
vi.mock("@/components/hosts/host-picker", () => ({ HostPicker: () => null }));
vi.mock("@/components/host-status-dot", () => ({ HostStatusDot: () => null }));
vi.mock("@/components/ui/combobox-trigger", () => ({ ComboboxTrigger: () => null }));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: React.PropsWithChildren) => children,
  DropdownMenuContent: () => null,
  DropdownMenuItem: () => null,
}));
vi.mock("@/components/ui/dropdown-trigger", () => ({ DropdownTrigger: () => null }));
vi.mock("@/components/ui/switch", () => ({
  Switch: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <button type="button">{accessibilityLabel}</button>
  ),
}));
vi.mock("@/components/settings/headings/settings-info-tip", () => ({
  SettingsInfoTip: () => null,
}));
vi.mock("@/screens/settings/host-page", () => ({
  HostAgentsPage: () => <SettingsRow label="Agent instructions" />,
  HostWorkspacesPage: () => <SettingsRow label="Automatic Git fetch" />,
}));
vi.mock("@/otto/agent-profiles/teams-section", () => ({
  TeamsPage: () => <span>Team roster</span>,
}));
vi.mock("@/screens/settings/metadata-generation-page", () => ({}));
vi.mock("@/screens/projects-screen", () => ({}));
vi.mock("@/screens/project-settings-screen", () => ({}));
vi.mock("@/plugins/gallery", () => ({
  PluginGalleryMenu: () => null,
  PluginPage: () => null,
  PluginGalleryPage: () => <span>Plugin gallery</span>,
}));
vi.mock("@/plugins/settings", () => ({
  PluginSettingsContent: ({
    serverId,
    pluginId,
    screenId,
  }: {
    serverId: string;
    pluginId: string;
    screenId: string;
  }) =>
    serverId === "test" && pluginId === "otto-speech" && screenId === "speech" ? (
      <SettingsCollapsibleRow label="Live voice recognition" testID="advanced">
        <SettingsRow label="Turn detection" />
      </SettingsCollapsibleRow>
    ) : null,
}));
vi.mock("@/screens/settings/appearance/appearance-section", () => ({
  AppearanceSection: () => null,
}));
vi.mock("@/screens/settings/open-location/open-location-section", () => ({
  OpenLocationSection: () => null,
}));
vi.mock("@/screens/settings/sidebar/sidebar-nav-section", () => ({
  SidebarNavSection: () => null,
}));
vi.mock("@/screens/settings/keyboard-shortcuts-section", () => ({
  KeyboardShortcutsSection: () => null,
}));
vi.mock("@/otto/zoom-recorder/use-status", () => ({
  useZoomRecorderStatus: (active: boolean) => ({ status: { available: active && f.recorder } }),
}));
vi.mock("@/otto/zoom-recorder/settings", () => ({
  ZoomRecorderSettings: () => <SettingsRow label="Record Zoom meetings" />,
}));
vi.mock("@/otto/editor/settings/page", () => ({}));
vi.mock("@/otto/editor/settings/device", () => ({ OttoEditorPreferences: () => null }));
vi.mock("@/otto/diff/preferences", () => ({ DiffPresentationSelect: () => null }));
vi.mock("@/components/diff-viewer", () => ({ DiffViewer: () => null }));
vi.mock("@/components/ui/select-field", () => ({ SelectField: () => null }));
vi.mock("@/hooks/use-changes-preferences", () => ({
  useChangesPreferences: () => ({ preferences: { presentation: "line" } }),
}));
vi.mock("@/desktop/components/desktop-permissions-section", () => ({
  DesktopPermissionsSection: () => null,
}));
vi.mock("@/desktop/components/desktop-notifications-section", () => ({
  DesktopNotificationsSection: () => null,
}));
vi.mock("@/desktop/browser/settings/browser-data-section", () => ({
  BrowserDataSection: () => null,
}));
vi.mock("@/desktop/components/integrations-section", () => ({ IntegrationsSection: () => null }));
vi.mock("@/desktop/updates/use-desktop-app-updater", () => ({}));
vi.mock("@/components/community-links", () => ({}));
vi.mock("@/stores/session-store", () => ({
  useSessionStore: Object.assign(
    (selector: (state: unknown) => unknown) =>
      selector({
        sessions: {
          test: {
            serverInfo: {
              features: Object.fromEntries(Array.from(f.features, (key) => [key, true])),
            },
          },
        },
      }),
    { getState: () => ({ sessions: {} }), subscribe: () => () => {} },
  ),
}));
vi.mock("@/diagnostics/store", () => ({ useAppDiagnosticStore: () => vi.fn() }));
vi.mock("@/changelog", () => ({}));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  f.native = false;
  f.compact = false;
  f.desktop = false;
  f.recorder = false;
  f.connected = true;
  f.loading = false;
  f.params = { section: "general" };
  f.plugins = [];
  f.features = new Set();
  f.hosts = [{ serverId: "test", label: "Test host" }];
  f.settings = {
    ...visualizerPreferenceDefaults,
    language: "system",
    sendBehavior: "queue",
    terminalScrollbackLines: 1000,
    sidebarNavItems: [],
    sidebarFooterItems: [],
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  expect(f.update).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("opens the native menu before indexing the catalog and indexes once per search session", () => {
  f.compact = true;
  f.native = true;
  const catalog = vi.spyOn(searchCatalog, "settingsCatalog");
  try {
    render(<SettingsIndexRoute />);
    expect(screen.getByTestId("settings-sidebar")).toBeDefined();
    expect(catalog).not.toHaveBeenCalled();
    search("   ");
    expect(catalog).not.toHaveBeenCalled();
    search("vertical");
    search("vertical tabs");
    expect(results().getByText("Default tab orientation")).toBeDefined();
    expect(catalog).toHaveBeenCalledTimes(1);
  } finally {
    catalog.mockRestore();
  }
});

it.each([false, true])("offers global search at Settings entry (compact %s)", (compact) => {
  f.compact = compact;
  if (compact) render(<SettingsIndexRoute />);
  else {
    const root = render(<SettingsIndexRoute />);
    expect(screen.getByText("/settings/general").textContent).toBe("/settings/general");
    root.unmount();
    render(<SettingsSectionRoute />);
  }
  const sidebar = within(screen.getByTestId("settings-sidebar"));
  expect(sidebar.getByText("General").textContent).toBe("General");
  expect(sidebar.queryByLabelText("Search settings")).not.toBeNull();
});

it.each([false, true])(
  "finds the default tab orientation on compact and wide screens (compact %s)",
  (compact) => {
    f.compact = compact;
    if (compact) render(<SettingsIndexRoute />);
    else render(<SettingsSectionRoute />);
    search("vertical tabs");
    expect(results().getByText("Default tab orientation")).toBeDefined();
    search("horizontal tabs");
    expect(results().getByText("Default tab orientation")).toBeDefined();
  },
);
it("honors the release setting parameter on the canonical language label", () => {
  f.params = { section: "general", setting: "app-general-general-language" };
  render(<SettingsSectionRoute />);
  const language = screen.getByText(i18n.t("settings.general.language.label"));
  expect(document.activeElement === language).toBe(true);
});

function search(value: string) {
  const input = screen.getByLabelText<HTMLInputElement>("Search settings");
  fireEvent.change(input, { target: { value } });
  return input;
}
function results() {
  return within(screen.getByTestId("settings-search-results"));
}
function plugin(id: string, screenId: string, title: string, serverId = "test") {
  return {
    serverId,
    id,
    sidebarItems: { header: [], footer: [] },
    legacySidebarItems: [],
    i18n: { resolve: (value: string) => value },
    locale: "en",
    settingsScreens: [{ id: screenId, title }],
  };
}

it("holds focus through typing, changing matches and empty results, then clears without remounting General", () => {
  f.loading = true;
  const view = render(<SettingsSectionRoute />);
  expect(screen.getByText("Loading settings...").textContent).toBe("Loading settings...");
  f.loading = false;
  view.rerender(<SettingsSectionRoute />);
  const input = screen.getByLabelText<HTMLInputElement>("Search settings");
  expect(document.activeElement).toBe(input);
  const original = screen.getByText(i18n.t("settings.general.language.label"));
  for (const text of ["c", "co", "CODE", "CODE   font", "font   CODE", ' "code font"  ']) {
    expect(search(text)).toBe(input);
    expect(input.value).toBe(text);
    expect(document.activeElement).toBe(input);
    expect(results().getByText("Code font").textContent).toBe("Code font");
  }
  search('"font code"');
  expect(results().getByText("No settings found").textContent).toBe("No settings found");
  search("    ");
  expect(screen.queryByTestId("settings-search-results")).toBeNull();
  search("terminal BUFFER");
  expect(results().getByText("Terminal scrollback").textContent).toBe("Terminal scrollback");
  expect(results().queryByText("Code font")).toBeNull();
  const clear = screen.getByRole("button", { name: "Clear search" });
  clear.focus();
  fireEvent.click(clear);
  expect(input.value).toBe("");
  expect(document.activeElement).toBe(input);
  expect(screen.queryByTestId("settings-search-results")).toBeNull();
  expect(screen.getByText(i18n.t("settings.general.language.label"))).toBe(original);
  expect(f.replace).not.toHaveBeenCalled();
});

it("routes a desktop category and a row through the real section page, scrolls, focuses and expires the highlight", () => {
  vi.useFakeTimers();
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    value: f.scroll,
    configurable: true,
  });
  try {
    const view = render(<SettingsSectionRoute />);
    search("terminal");
    fireEvent.click(results().getByTestId("settings-search-result-section-terminal"));
    expect(f.replace).toHaveBeenCalledWith("/settings/terminal");
    fireEvent.click(results().getByText("Terminal scrollback"));
    expect(f.replace).toHaveBeenLastCalledWith(
      "/settings/terminal?setting=app-general-general-terminal-scrollback",
    );
    f.params = { section: "terminal", setting: "app-general-general-terminal-scrollback" };
    view.rerender(<SettingsSectionRoute />);
    const label = screen.getByTestId("settings-search-highlight");
    expect(label.textContent).toBe("Terminal scrollback");
    expect(label.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(label);
    expect(f.scroll.mock.contexts).toEqual([label]);
    expect(f.scroll).toHaveBeenCalledWith({ block: "center" });
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByTestId("settings-search-highlight")).toBeNull();
    expect(document.activeElement).toBe(label);
    expect(screen.getByLabelText<HTMLInputElement>("Terminal scrollback lines").value).toBe("1000");
    expect(f.push).not.toHaveBeenCalled();
  } finally {
    if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("shows Speech controls directly alongside Agent settings only on a supported host", () => {
  f.params = { serverId: "test", hostSection: "agents" };
  f.plugins = [plugin("otto-speech", "speech", "Speech")];
  f.features = new Set(["pluginSettings", "ottoSpeech"]);
  const view = render(<SettingsHostRoute />);
  expect(screen.getByText("Agent instructions")).toBeTruthy();
  expect(screen.getByTestId("advanced-toggle")).toBeTruthy();
  expect(screen.queryByTestId("settings-feature-speech")).toBeNull();
  expect(screen.queryByTestId("settings-feature-title")).toBeNull();
  f.features = new Set(["pluginSettings"]);
  view.rerender(<SettingsHostRoute />);
  expect(screen.getByText("Agent instructions")).toBeTruthy();
  expect(screen.queryByTestId("advanced-toggle")).toBeNull();
});

it("scopes a compact plugin hit to the selected host and reveals its collapsed target without invoking a setting", () => {
  f.compact = true;
  f.plugins = [
    plugin("otto-speech", "speech", "Speech"),
    plugin("hidden", "other", "Other voice", "second"),
  ];
  f.features = new Set(["pluginSettings", "ottoSpeech"]);
  const view = render(<SettingsIndexRoute />);
  search("voice");
  expect(results().queryByText("Other voice")).toBeNull();
  fireEvent.click(results().getByText("Turn detection"));
  const route = f.push.mock.calls[0][0];
  expect(route).toEqual({
    pathname: "/settings/hosts/[serverId]/[hostSection]",
    params: {
      serverId: "test",
      hostSection: "agents",
      feature: "speech",
      setting: expect.stringContaining("turn"),
    },
  });
  expect(f.replace).not.toHaveBeenCalled();
  f.params = route.params;
  view.rerender(<SettingsHostRoute />);
  expect(screen.getByText("Agent instructions")).toBeTruthy();
  expect(screen.queryByTestId("settings-feature-title")).toBeNull();
  expect(
    within(screen.getByTestId("advanced-toggle")).getByRole("button").getAttribute("aria-expanded"),
  ).toBe("true");
  expect(screen.getByTestId("settings-search-highlight").textContent).toBe("Turn detection");
  fireEvent.click(within(screen.getByTestId("advanced-toggle")).getByRole("button"));
  expect(screen.queryByText("Turn detection")).toBeNull();
});

it("routes the diff preview search to the always-visible sample in the presentation card", () => {
  const view = render(<SettingsSectionRoute />);
  search("diff preview");
  fireEvent.click(results().getByText("Diff preview"));
  expect(f.replace).toHaveBeenCalledWith("/settings/editor?setting=preview-diff");
  f.params = { section: "editor", setting: "app-general-general-language" };
  view.rerender(<SettingsSectionRoute />);
  const card = within(screen.getByTestId("diff-settings"));
  expect(card.getByText("Default diff presentation")).toBeTruthy();
  expect(card.getByText("Diff preview")).toBeTruthy();
  expect(card.queryByTestId("diff-preview-toggle")).toBeNull();
  expect(screen.queryByTestId("settings-search-highlight")).toBeNull();
  f.params = { section: "editor", setting: "preview-diff" };
  view.rerender(<SettingsSectionRoute />);
  expect(screen.getByTestId("settings-search-highlight").textContent).toBe("Diff preview");
});

it("follows Host capabilities, exact host identity and an offline change", () => {
  const view = render(<SettingsSectionRoute />);
  search("git fetch");
  expect(results().queryByText("Automatic Git fetch")).toBeNull();
  f.features.add("ottoGitFetch");
  view.rerender(<SettingsSectionRoute />);
  expect(results().getByText("Host · Test host · Workspaces").textContent).toContain("Test host");
  fireEvent.click(results().getByText("Automatic Git fetch"));
  expect(f.replace).toHaveBeenCalledWith("/settings/hosts/test/workspaces?setting=git-fetch");
  f.params = { serverId: "test", hostSection: "workspaces", setting: "git-fetch" };
  view.rerender(<SettingsHostRoute />);
  expect(screen.getByTestId("settings-search-highlight").textContent).toBe("Automatic Git fetch");
  f.connected = false;
  f.plugins = [plugin("sample", "example", "Sample screen")];
  f.features.add("pluginSettings");
  view.rerender(<SettingsHostRoute />);
  search("git fetch");
  const offlineResult = results().getByTestId("settings-search-result-git-fetch");
  expect(offlineResult.textContent).toContain("Host disconnected");
  fireEvent.click(offlineResult);
  expect(f.replace).toHaveBeenCalledTimes(1);
  search("sample screen");
  expect(results().getByText(/Host disconnected/).textContent).toContain("Host disconnected");
  fireEvent.click(results().getByText("Sample screen"));
  expect(f.replace).toHaveBeenCalledTimes(1);
});

it("keeps unsupported results out, retains accurate storage descriptions and updates live plugin registration", () => {
  f.plugins = [
    plugin("otto-artifacts", "artifacts", "Artifacts"),
    plugin("otto-workflows", "workflows", "Workflows"),
    plugin("otto-project-knowledge", "knowledge", "Knowledge"),
  ];
  const view = render(<SettingsSectionRoute />);
  search("storage");
  expect(results().queryByText("Artifacts storage")).toBeNull();
  f.features = new Set(["pluginSettings", "ottoArtifacts", "ottoWorkflows", "ottoKnowledge"]);
  view.rerender(<SettingsSectionRoute />);
  expect(results().getByText("Workflow storage").textContent).toBe("Workflow storage");
  fireEvent.click(results().getByText("Artifacts storage"));
  expect(f.replace).toHaveBeenCalledWith(
    expect.objectContaining({
      params: expect.objectContaining({
        serverId: "test",
        hostSection: "workspaces",
        feature: "artifacts",
      }),
    }),
  );
  search("knowledge");
  expect(results().getByText("Knowledge").textContent).toBe("Knowledge");
  expect(results().queryByText("Workflow storage")).toBeNull();
  expect(results().queryByText("Artifacts storage")).toBeNull();
  f.plugins = [];
  view.rerender(<SettingsSectionRoute />);
  expect(results().getByText("No settings found").textContent).toBe("No settings found");
});

it("explains gated settings, hides desktop-only destinations off desktop and never searches saved values", () => {
  f.settings.featureEnabled = { visualizer: false };
  f.settings.fileEditorCustomCommand = "value-never-indexed";
  const view = render(<SettingsSectionRoute />);
  search("value-never-indexed");
  expect(results().getByText("No settings found").textContent).toBe("No settings found");
  search("fps");
  expect(results().getByText(/Enable Visualizer to edit/).textContent).toContain(
    "Enable Visualizer",
  );
  fireEvent.click(results().getByText("FPS meter"));
  expect(f.replace).not.toHaveBeenCalled();
  search("cookies");
  expect(results().queryByText("Cookies and site data")).toBeNull();
  f.desktop = true;
  view.rerender(<SettingsSectionRoute />);
  expect(results().getByText("Cookies and site data").textContent).toBe("Cookies and site data");
});

it("shows Zoom meetings only in desktop Integrations and routes supported recorder searches there", () => {
  f.params = { section: "general" };
  const view = render(<SettingsSectionRoute />);
  search("zoom");
  expect(results().queryByText("Record Zoom meetings")).toBeNull();
  f.desktop = true;
  view.rerender(<SettingsSectionRoute />);
  expect(screen.queryByText("Record Zoom meetings")).toBeNull();
  f.recorder = true;
  view.rerender(<SettingsSectionRoute />);
  fireEvent.click(results().getByText("Record Zoom meetings"));
  expect(f.replace).toHaveBeenLastCalledWith(
    "/settings/integrations?setting=desktop-zoom-recorder",
  );
  f.params = { section: "integrations" };
  view.rerender(<SettingsSectionRoute />);
  search("");
  expect(screen.getByText("Record Zoom meetings")).toBeTruthy();
});

it("opens the add-host choice for a host category when no host is registered", () => {
  f.hosts = [];
  render(<SettingsSectionRoute />);
  search("providers");
  fireEvent.click(results().getByTestId("settings-search-result-section-providers"));
  expect(f.addHost).toHaveBeenCalledTimes(1);
  expect(f.replace).not.toHaveBeenCalled();
});

it("keeps quoted terms together, scopes Brain HTTPS, and indexes only the live plugin title", () => {
  const rows = settingsCatalog({
    t: i18n.t,
    desktop: false,
    serverId: "test",
    plugins: [plugin("otto-brain", "brain", "Brain")],
    features: new Set(["pluginSettings", "ottoBrain"]),
    sections: [
      { id: "plugins", labelKey: "settings.hostSections.plugins" },
      { id: "brain", labelKey: "settings.hostSections.brain" },
    ],
    visualizer: true,
    suggestions: true,
    vim: false,
  });
  expect(matchingSettings(rows, " HTTPS  brain ").map((row) => row.title)).toEqual([
    "Use HTTPS",
    "HTTPS",
  ]);
  expect(matchingSettings(rows, '""')).toEqual([]);
  expect(matchingSettings(rows, '"HTTPS and certificates"').map((row) => row.title)).toEqual([
    "HTTPS",
  ]);
});

it("matches the release HTTPS phrase and distinguishes the remote connection from the owner", () => {
  f.plugins = [plugin("otto-brain", "brain", "Brain")];
  f.features = new Set(["pluginSettings", "ottoBrain"]);
  render(<SettingsSectionRoute />);
  search('"use https"');
  expect(results().queryByText("Use HTTPS")?.textContent).toBe("Use HTTPS");
  expect(results().queryByText("HTTPS")).toBeNull();
  search('"https brain"');
  expect(results().getByText("No settings found").textContent).toBe("No settings found");
});

it("makes current sidebar and desktop shortcut rows discoverable without changing them", () => {
  f.desktop = true;
  render(<SettingsSectionRoute />);
  search("sidebar history");
  expect(results().queryByText("History")?.textContent).toBe("History");
  search("shortcuts");
  expect(results().getAllByRole("button").length).toBeGreaterThan(10);
  search("microphone");
  expect(results().getByText(i18n.t("settings.permissions.microphone")).textContent).toBe(
    i18n.t("settings.permissions.microphone"),
  );
});

it("targets the current Visualizer row and updates focus when the setting changes within a page", async () => {
  const view = render(<SettingsSectionRoute />);
  search("fps");
  fireEvent.click(results().getByText("FPS meter"));
  expect(f.replace).toHaveBeenCalledWith(
    "/settings/visualizer?setting=app-visualizer-rendering-fps-meter",
  );
  f.params = { section: "visualizer", setting: "app-visualizer-rendering-fps-meter" };
  view.rerender(<SettingsSectionRoute />);
  const label = await screen.findByTestId("settings-search-highlight");
  expect(label.textContent).toBe("FPS meter");
  expect(document.activeElement).toBe(label);
  f.params = { section: "visualizer", setting: "app-visualizer-rendering-node-shape" };
  view.rerender(<SettingsSectionRoute />);
  expect(screen.getByTestId("settings-search-highlight").textContent).toBe("Node shape");
  expect(document.activeElement).toBe(screen.getByTestId("settings-search-highlight"));
});

it("finds a localized title while keeping the destination stable", async () => {
  await loadLocale("fr");
  const rows = settingsCatalog({
    t: i18n.getFixedT("fr"),
    desktop: false,
    serverId: null,
    plugins: [],
    features: new Set(),
    sections: [{ id: "general", labelKey: "settings.sections.general" }],
    visualizer: true,
    suggestions: true,
    vim: false,
  });
  expect(matchingSettings(rows, "langue")).toEqual([
    expect.objectContaining({ id: "app-general-general-language", label: "Langue" }),
  ]);
});

it("waits for a late storage row and does not focus a second project override with the same label", () => {
  const rows = settingsCatalog({
    t: i18n.t,
    desktop: false,
    serverId: "test",
    plugins: [plugin("otto-artifacts", "artifacts", "Artifacts")],
    features: new Set(["pluginSettings", "ottoArtifacts"]),
    sections: [{ id: "workspaces", labelKey: "settings.hostSections.workspaces" }],
    visualizer: true,
    suggestions: true,
    vim: false,
  });
  const item = matchingSettings(rows, "artifacts storage")[0];
  const view = render(
    <SettingsPage item={item}>
      <span>Loading</span>
    </SettingsPage>,
  );
  expect(screen.queryByTestId("settings-search-highlight")).toBeNull();
  function page(project: boolean) {
    return (
      <SettingsPage item={item}>
        <SettingsRow label="New artifacts" />
        {project ? <SettingsRow label="New artifacts" /> : null}
      </SettingsPage>
    );
  }
  view.rerender(page(false));
  const first = screen.getByTestId("settings-search-highlight");
  expect(document.activeElement).toBe(first);
  view.rerender(page(true));
  expect(screen.getAllByTestId("settings-search-highlight")).toHaveLength(1);
  expect(document.activeElement).toBe(first);
});

it("indexes each desktop and host category once with resolved titles and descriptions", () => {
  f.desktop = true;
  f.features = new Set([
    "mcpServer",
    "ottoAgentTeams",
    "pluginSettings",
    "ottoBrain",
    "ottoKnowledge",
  ]);
  f.plugins = [
    plugin("otto-brain", "brain", "Brain"),
    plugin("otto-project-knowledge", "knowledge", "Knowledge"),
    plugin("otto-integrations", "connectors", "Connectors"),
  ];
  render(<SettingsSectionRoute />);
  const categories = new Set<string>();
  for (const scope of ["desktop", "app", "host"]) {
    search(scope);
    const hits = results().getAllByTestId(/^settings-search-result-/);
    const ids = hits.map((hit) => hit.getAttribute("data-testid")!);
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      hits
        .map((hit) => hit.textContent)
        .filter((text) => /settings\.|\{\{|^keyboardShortcuts\./.test(text ?? "")),
    ).toEqual([]);
    for (const id of ids) {
      const prefix = "settings-search-result-section-";
      if (id.startsWith(prefix)) categories.add(id.slice(prefix.length));
    }
  }
  // An old Storage bookmark explains the missing image controls. It is not an available category.
  expect(categories).toEqual(
    new Set([
      ...SETTINGS_SECTION_SLUGS,
      ...HOST_SECTION_SLUGS.filter((section) => section !== "storage"),
    ]),
  );
});

it("drops stale matches when host scope changes with an active query", () => {
  f.plugins = [plugin("sample", "example", "Sample screen")];
  f.features.add("pluginSettings");
  const view = render(<SettingsSectionRoute />);
  const input = search("sample screen");
  expect(results().getByText("Sample screen").textContent).toBe("Sample screen");
  f.hosts = [{ serverId: "second", label: "Other host" }];
  view.rerender(<SettingsSectionRoute />);
  expect(results().getByText("No settings found").textContent).toBe("No settings found");
  expect(document.activeElement).toBe(input);
  expect(f.replace).not.toHaveBeenCalled();
});

it("ignores late native measurements and announces only a visible current label", () => {
  f.native = true;
  const measured: Array<
    (x: number, y: number, width: number, height: number, left: number, top: number) => void
  > = [];
  const measure = vi
    .spyOn(UIManager, "measureLayout")
    .mockImplementation((_node, _content, _fail, success) => {
      measured.push(success);
    });
  const announce = vi
    .spyOn(AccessibilityInfo, "setAccessibilityFocus")
    .mockImplementation(() => {});
  const scrollTo = vi.fn();
  const scroll = { current: { scrollTo } as unknown as import("react-native").ScrollView };
  const content = {
    current: document.createElement("div") as unknown as import("react-native").View,
  };
  const requests = ["First", "Hidden", "Current"].map((label) => ({
    item: { label, id: label },
    scroll,
    content,
    claim: () => true,
  }));
  const [first, hidden, current] = requests.map((request) => (
    <SearchTarget.Provider value={request} key={request.item.id}>
      <SettingsLabel>{request.item.label}</SettingsLabel>
    </SearchTarget.Provider>
  ));
  try {
    const view = render(first);
    view.rerender(hidden);
    act(() => measured[0](0, 500, 150, 22, 0, 0));
    act(() => measured[1](0, 500, 0, 0, 0, 0));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    view.rerender(current);
    expect(measure.mock.calls[2][1]).toBe(content.current);
    act(() => measured[2](0, 224, 150, 22, 0, 0));
    expect(scrollTo).toHaveBeenCalledWith({ y: 200, animated: true });
    expect(announce).toHaveBeenCalledExactlyOnceWith(74);
    expect(screen.getByTestId("settings-search-highlight").textContent).toBe("Current");
  } finally {
    measure.mockRestore();
    announce.mockRestore();
    f.native = false;
  }
});

it("resolves release vocabulary to today's owners, including the registered Bitbucket screen", () => {
  f.features = new Set(["pluginSettings", "ottoGitFetch"]);
  f.plugins = [plugin("otto-integrations", "bitbucket", "Bitbucket connections")];
  render(<SettingsSectionRoute />);
  for (const [term, label, path] of [
    ["structural", "Default diff presentation", "/settings/editor?setting=default-diff"],
    ["external editor", "File editor", "/settings/editor?setting=app-editor-editing-file-editor"],
    ["fetch interval", "Fetch interval", "/settings/hosts/test/workspaces?setting=git-interval"],
    [
      "markdown",
      "Always edit Markdown in Otto",
      "/settings/editor?setting=app-editor-editing-always-use-otto-editor-for-markdown-files",
    ],
  ]) {
    search(term);
    fireEvent.click(results().getByText(label));
    expect(f.replace).toHaveBeenLastCalledWith(path);
  }
  search("bitbucket");
  fireEvent.click(results().getByText("Bitbucket connections"));
  expect(f.replace).toHaveBeenLastCalledWith(
    expect.objectContaining({
      params: expect.objectContaining({
        serverId: "test",
        hostSection: "workspaces",
        feature: "bitbucket",
      }),
    }),
  );
});

it("offers a single voice destination as Otto Speech is enabled and disabled on this host", () => {
  f.features = new Set(["pluginSettings", "ottoSpeech", "speechSettings"]);
  f.plugins = [plugin("otto-speech", "speech", "Speech", "second")];
  const view = render(<SettingsSectionRoute />);
  expect(screen.getByTestId("settings-host-section-voice")).toBeTruthy();
  f.plugins = [plugin("otto-speech", "speech", "Speech")];
  view.rerender(<SettingsSectionRoute />);
  expect(screen.queryByTestId("settings-host-section-voice")).toBeNull();
  search("voice");
  expect(results().getByText("Speech")).toBeTruthy();
  search("activity voice cues");
  expect(results().queryByText("Activity voice cues")).toBeNull();
  expect(results().getByText("Spoken activity cues")).toBeTruthy();
  search("local models");
  fireEvent.click(results().getByText("Provider setup and local models"));
  expect(f.replace).toHaveBeenLastCalledWith(
    expect.objectContaining({
      params: expect.objectContaining({
        serverId: "test",
        hostSection: "agents",
        feature: "speech",
        setting: expect.stringContaining("providers"),
      }),
    }),
  );
  search("");
  f.plugins = [];
  view.rerender(<SettingsSectionRoute />);
  expect(screen.getByTestId("settings-host-section-voice")).toBeTruthy();
});

it("keeps built-ins and third-party settings in their own categories as registrations change", () => {
  f.plugins = [
    plugin("otto-brain", "brain", "Brain"),
    plugin("otto-integrations", "connectors", "Connectors"),
    plugin("sample", "brain", "Sample controls"),
  ];
  f.features = new Set(["pluginSettings", "ottoBrain", "ottoAgentTeams"]);
  const view = render(<SettingsSectionRoute />);
  expect(screen.getByTestId("settings-host-section-brain")).toBeTruthy();
  expect(screen.getByTestId("settings-host-section-connectors")).toBeTruthy();
  search("agent teams");
  fireEvent.click(results().getByText("Teams"));
  expect(f.replace).toHaveBeenLastCalledWith("/settings/hosts/test/teams");
  search("sample controls");
  expect(results().getByText("Host · Test host · Extensions")).toBeTruthy();
  search("use https");
  expect(results().getByText("Host · Test host · Brain")).toBeTruthy();
  f.plugins = [];
  view.rerender(<SettingsSectionRoute />);
  expect(results().getByText("No settings found")).toBeTruthy();
  search("");
  expect(screen.queryByTestId("settings-host-section-brain")).toBeNull();
  expect(screen.queryByTestId("settings-host-section-connectors")).toBeNull();
  expect(screen.getByTestId("settings-host-section-teams")).toBeTruthy();
});
