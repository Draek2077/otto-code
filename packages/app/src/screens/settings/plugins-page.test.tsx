import { ActionRegistryProvider, createActionRegistry, createActionScopeStore } from "@/actions";
import { subscriptionFixture } from "@/runtime/subscription-fixture";
/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PluginListItem, PluginLogEntry } from "@getpaseo/protocol/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// OTTO(settings): the gallery owns the list; actions and logs live on the plugin detail page.
import { PluginGalleryPage } from "@/plugins/gallery/gallery-page";
import { PluginActionsMenu } from "@/plugins/gallery/menus";
import { usePluginActions } from "@/plugins/gallery/actions";
import { usePluginList } from "@/plugins/plugin-list";

vi.mock("react-native-keyboard-controller", async () => ({
  KeyboardAwareScrollView: (await import("react-native")).ScrollView,
}));
vi.mock("@/contexts/toast-api-context", () => ({
  useToast: () => ({ show: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/plugins/registry", () => ({ useInstalledPlugins: () => [] }));
vi.mock("@/plugins/gallery/queries", async () => {
  const { usePluginList: useLivePluginList } = await import("@/plugins/plugin-list");
  return {
    useLivePluginList,
    usePluginDirectory: () => ({ query: { data: undefined }, supported: false }),
  };
});
vi.mock("@/plugins/gallery/browse-tab", () => ({
  BrowseTab: () => <div data-testid="browse-tab" />,
}));
vi.mock("@/plugins/gallery/install-sheet", () => ({ InstallPluginSheet: () => null }));
vi.mock("@/plugins/gallery/installed-tab", () => ({ InstalledTab: () => null }));
vi.mock("@/plugins/gallery/plugins-off-alert", () => ({ PluginsOffAlert: () => null }));
vi.mock("@/components/markdown/parser-ready", () => ({ preloadMarkdownParser: () => {} }));

function PluginDetailActions({ serverId }: { serverId: string }) {
  const installed = usePluginList(serverId).data?.[0];
  const actions = usePluginActions(serverId);
  const runAction = React.useCallback<
    NonNullable<React.ComponentProps<typeof PluginActionsMenu>["onAction"]>
  >(
    (action) => {
      if (installed) void actions.run(action, installed);
    },
    [actions, installed],
  );
  return installed ? (
    <>
      <span>{installed.id}</span>
      <PluginActionsMenu
        serverId={serverId}
        plugin={installed}
        pendingAction={actions.pending?.action}
        onAction={runAction}
      />
    </>
  ) : null;
}

void testI18n;

const runtime = vi.hoisted(() => ({
  connected: true,
  supported: true,
  logsSupported: true,
  client: null as DaemonClient | null,
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => runtime.client,
  useHostRuntimeIsConnected: () => runtime.connected,
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (_serverId: string, feature: string) => {
    if (feature === "pluginLogs") return runtime.logsSupported;
    return runtime.supported;
  },
}));

vi.mock("@/components/adaptive-modal-sheet", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");
  const actual = await vi.importActual<typeof import("@/components/adaptive-modal-sheet")>(
    "@/components/adaptive-modal-sheet",
  );
  return {
    ...actual,
    AdaptiveModalSheet: ({
      header,
      children,
      onClose,
    }: {
      header: { title: string; actions?: React.ReactNode };
      children: React.ReactNode;
      onClose(): void;
    }) =>
      ReactModule.createElement(
        "div",
        { role: "dialog" },
        ReactModule.createElement("h2", null, header.title),
        header.actions,
        ReactModule.createElement("button", { type: "button", onClick: onClose }, "Close"),
        children,
      ),
  };
});

vi.mock("react-native-reanimated", () => ({
  default: { View: "div" },
  useReducedMotion: () => true,
  FadeIn: { duration: () => undefined }, // OTTO(settings): opened plugin menus use this entrance.
  Keyframe: class {
    duration() {
      return this;
    }
  },
  Easing: { ease: "ease", inOut: (value: unknown) => value },
  interpolateColor: (value: number, _input: number[], output: string[]) =>
    value >= 1 ? output[1] : output[0],
  useAnimatedStyle: (factory: () => unknown) => factory(),
  useDerivedValue: (factory: () => unknown) => ({ value: factory() }),
  withTiming: (value: unknown) => value,
}));

vi.mock("@gorhom/bottom-sheet", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");
  const { ScrollView, TextInput } =
    await vi.importActual<typeof import("react-native")>("react-native");
  return {
    BottomSheetBackdrop: () => null,
    BottomSheetHandle: () => null,
    BottomSheetModal: ReactModule.forwardRef(() => null),
    BottomSheetScrollView: ScrollView,
    BottomSheetTextInput: TextInput,
    useBottomSheetInternal: () => null,
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

function plugin(enabled = true): PluginListItem {
  return {
    id: "example",
    description: "Reviews changes before merge",
    path: "/plugins/example",
    enabled,
    status: enabled ? "running" : "disabled",
  };
}

async function selectPluginAction(action: string): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Actions for example" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

function createClient() {
  return {
    observeEvents: () =>
      subscriptionFixture(
        Promise.resolve({ events: ["status.plugin_catalog_changed"] }),
        () => () => {},
      ),
    getDaemonConfig: vi.fn(async () => ({ config: { pluginsEnabled: true } })),
    patchDaemonConfig: vi.fn(async () => ({ config: { pluginsEnabled: true } })),
    listPlugins: vi.fn(async (): Promise<PluginListItem[]> => []),
    installPluginSource: vi.fn(async () => plugin()),
    reloadPlugin: vi.fn(async () => plugin()),
    enablePlugin: vi.fn(async () => plugin()),
    disablePlugin: vi.fn(async () => plugin(false)),
    removePlugin: vi.fn(async () => undefined),
    getPluginLogs: vi.fn(async (): Promise<PluginLogEntry[]> => []),
  };
}

type PluginClient = ReturnType<typeof createClient>;

function renderPage(client: PluginClient | null, gallery = false): void {
  runtime.client = client as unknown as DaemonClient | null;
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  const element: ReactElement = (
    <ActionRegistryProvider actions={actions} scopes={scopes}>
      <QueryClientProvider client={queryClient}>
        {gallery ? (
          <PluginGalleryPage serverId="host-a" />
        ) : (
          <PluginDetailActions serverId="host-a" />
        )}
      </QueryClientProvider>
    </ActionRegistryProvider>
  );
  render(element);
}

describe("Host plugin gallery and actions", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    runtime.connected = true;
    runtime.supported = true;
    runtime.logsSupported = true;
    runtime.client = null;
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // OTTO(plugins): even a host that reports built-ins as configurable cannot expose their switches.
  it("keeps bundled features out of extension management", async () => {
    const client = createClient();
    client.listPlugins.mockResolvedValue([
      { ...plugin(), id: "otto-speech" },
      { ...plugin(), id: "otto-brain" },
    ]);
    renderPage(client, true);
    expect(await screen.findByTestId("browse-tab")).toBeDefined();
    expect(screen.queryByTestId("plugin-row-otto-speech")).toBeNull();
    expect(screen.queryByTestId("plugin-row-otto-brain")).toBeNull();
  });

  it("renders the offline state", () => {
    runtime.connected = false;
    renderPage(null, true);

    expect(screen.getByRole("alert").textContent).toContain("Extension host is offline");
  });

  it("renders a catalog error and retries through the real query", async () => {
    const client = createClient();
    client.listPlugins.mockRejectedValueOnce(new Error("catalog exploded"));
    renderPage(client, true);

    expect(await screen.findByText("Unable to load extensions")).toBeDefined();
    expect(screen.getByText("catalog exploded")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(client.listPlugins).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("browse-tab")).toBeDefined();
  });

  it.each([
    ["reloadPlugin", "Reload"],
    ["removePlugin", "Uninstall"],
  ] as const)("runs %s from the plugin actions menu", async (method, action) => {
    const client = createClient();
    client.listPlugins.mockResolvedValue([plugin()]);
    renderPage(client);

    await selectPluginAction(action);

    await waitFor(() => expect(client[method]).toHaveBeenCalledTimes(1));
  });

  it("hides the logs action when the host does not advertise support", async () => {
    runtime.logsSupported = false;
    const client = createClient();
    client.listPlugins.mockResolvedValue([plugin()]);
    renderPage(client);

    await screen.findByText("example");
    fireEvent.click(screen.getByRole("button", { name: "Actions for example" }));
    expect(screen.queryByRole("menuitem", { name: "Logs" })).toBeNull();
  });

  it("opens readable stdout and stderr logs and refreshes them", async () => {
    const client = createClient();
    client.listPlugins.mockResolvedValue([plugin()]);
    client.getPluginLogs.mockResolvedValue([
      {
        sequence: 1,
        timestamp: "2026-08-16T12:00:00.000Z",
        stream: "stdout",
        message: "ready",
      },
      {
        sequence: 2,
        timestamp: "2026-08-16T12:00:01.000Z",
        stream: "stderr",
        message: "warning",
      },
    ]);
    renderPage(client);

    await selectPluginAction("Logs");

    expect(await screen.findByRole("dialog")).toBeDefined();
    expect(screen.getByText("Logs: example")).toBeDefined();
    expect(await screen.findByText("ready")).toBeDefined();
    expect(screen.getByText("warning")).toBeDefined();
    expect(screen.getByText(/stdout/)).toBeDefined();
    expect(screen.getByText(/stderr/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(client.getPluginLogs).toHaveBeenCalledTimes(2));
  });

  it("shows empty and recoverable error states for plugin logs", async () => {
    const client = createClient();
    client.listPlugins.mockResolvedValue([plugin()]);
    client.getPluginLogs.mockRejectedValueOnce(new Error("logs exploded"));
    renderPage(client);

    await selectPluginAction("Logs");
    expect(await screen.findByText("Unable to load extension logs")).toBeDefined();
    expect(screen.getByText("logs exploded")).toBeDefined();

    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" }).at(-1)!);
    await waitFor(() => expect(client.getPluginLogs).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("No extension output yet")).toBeDefined();
  });
});
