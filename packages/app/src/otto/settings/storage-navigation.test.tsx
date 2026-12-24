/** @vitest-environment jsdom */
import React from "react";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import { ActionRegistryProvider, createActionRegistry, createActionScopeStore } from "@/actions";
import { i18n } from "@/i18n/i18next";
import { subscriptionFixture } from "@/runtime/subscription-fixture";
import { HostSettingsLinks } from "./host-settings";
import { registeredHostScreens } from "./host-screens";
import type { HostFeatureName } from "@/runtime/host-features";
import { PluginSettingsContent } from "@/plugins/settings";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes";

void i18n;
const fixture = vi.hoisted(() => ({
  push: vi.fn(),
  invoke: vi.fn(),
  plugins: new Map<string, unknown>(),
  features: new Set<string>(),
  visible: true,
  retained: true,
  connected: true,
  client: {} as object,
}));
vi.mock("@/plugins/client-state/api", () => ({
  getPluginClientApi: (plugin: { paseo: object }) => ({ paseo: plugin.paseo }),
}));
vi.mock("@/plugins/gallery", () => ({ PluginGalleryPage: () => null }));
vi.mock("expo-router", () => ({
  router: { push: fixture.push },
  useRouter: () => ({ push: fixture.push, replace: fixture.push }),
}));
vi.mock("@/plugins/registry", () => ({
  useInstalledPlugins: () => [...fixture.plugins.values()],
  useInstalledPlugin: (host: string, id: string) =>
    host === "selected" ? fixture.plugins.get(id) : undefined,
  pluginRegistry: { getEvaluationError: () => null },
}));
vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => fixture.client,
  useHostRuntimeIsConnected: () => fixture.connected,
  useHosts: () => [],
  getHostRuntimeStore: () => ({
    getClient: (host: string) => (host === "selected" ? fixture.client : null),
  }),
}));
vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (_host: string, key: string) => fixture.features.has(key),
  useHostFeatureAvailabilityMap: (hosts: string[], key: string) =>
    new Map(hosts.map((host) => [host, fixture.features.has(key)])),
}));
vi.mock("@/hooks/use-app-visible", () => ({ useAppVisible: () => fixture.visible }));
vi.mock("@/components/retained-panel", () => ({ useRetainedPanelActive: () => fixture.retained }));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/plugins/theme", () => ({ toPluginTheme: () => ({}) }));
vi.mock("@/otto/artifacts/detail", () => ({}));
vi.mock("@/otto/artifacts/create", () => ({}));
vi.mock("@/otto/artifacts/route-destination", () => ({}));
vi.mock("@/otto/ui/feature-browser", () => ({ FeatureScopeSelect: () => null }));

vi.stubGlobal("React", React);
const { ArtifactsSettings } = await import("@/otto/artifacts/bridge");
const { WorkflowsSettings } = await import("@/otto/workflows/bridge");
const { SchedulesSettings } = await import("@/otto/schedules/bridge");
const storage = [
  {
    name: "Artifacts",
    id: "artifacts",
    feature: "ottoArtifacts",
    Component: ArtifactsSettings,
    method: "artifacts.defaults.read.request",
    control: "New artifacts: Selected daemon host",
  },
  {
    name: "Workflows",
    id: "workflows",
    feature: "ottoWorkflows",
    Component: WorkflowsSettings,
    method: "workflows.settings.read.request",
    control: "New Workflow documents: Owning daemon host",
  },
  {
    name: "Schedules",
    id: "schedules",
    feature: "scheduleTargets",
    Component: SchedulesSettings,
    method: "schedules.defaults.read.request",
    control: "Default location: This host",
  },
];
function cache() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}
beforeEach(() => {
  fixture.visible = true;
  fixture.retained = true;
  fixture.connected = true;
  fixture.features = new Set([
    "ottoKnowledge",
    "pluginManagement",
    "pluginSettings",
    "pluginSourceInstallation",
    ...storage.map((item) => item.feature),
  ]);
  fixture.client = {
    listPlugins: async () => [],
    getDaemonConfig: async () => ({ config: { pluginsEnabled: true } }),
    observeEvents: () =>
      subscriptionFixture(
        Promise.resolve({ events: ["status.plugin_catalog_changed"] }),
        () => () => {},
      ),
    invokePluginRpc: fixture.invoke,
  };
  fixture.invoke.mockImplementation(async (_plugin: string, method: string) => {
    if (!storage.some((entry) => entry.method === method))
      throw new Error("Unexpected storage call " + method);
    return { ok: true, value: { location: "host", revision: "a".repeat(64) } };
  });
  for (const { id, Component, name } of storage) {
    const pluginId = "otto-" + id;
    fixture.plugins.set(pluginId, {
      id: pluginId,
      serverId: "selected",
      queryClient: cache(),
      lifetime: new AbortController(),
      i18n: new PluginTranslationRuntime({ getLocale: () => "en", subscribe: () => () => {} }),
      locale: "en",
      subscribe: () =>
        Object.assign(vi.fn(), { ready: Promise.resolve(), release: async () => {} }),
      settingsScreens: [{ id, title: name, Component }],
      paseo: { projects: { list: async () => ({ projects: [] }) } },
      invoke: (method: string, input: unknown) => fixture.invoke(pluginId, method, input),
    });
  }
  fixture.plugins.set("otto-project-knowledge", {
    serverId: "selected",
    id: "otto-project-knowledge",
    settingsScreens: [{ id: "knowledge" }],
  });
});
afterEach(() => {
  cleanup();
  fixture.plugins.clear();
  vi.clearAllMocks();
});
afterAll(() => vi.unstubAllGlobals());

function page(host = "selected") {
  return (
    <QueryClientProvider client={cache()}>
      <HostSettingsLinks
        serverId={host}
        section="workspaces"
        screens={registeredHostScreens(
          host,
          Array.from(fixture.plugins.values()) as Parameters<typeof registeredHostScreens>[1],
          fixture.features as Set<HostFeatureName>,
        )}
      />
    </QueryClientProvider>
  );
}
function route(id: string) {
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  return (
    <ActionRegistryProvider actions={actions} scopes={scopes}>
      <PluginSettingsContent serverId="selected" pluginId={"otto-" + id} screenId={id} />
    </ActionRegistryProvider>
  );
}

test("built-in storage settings are reachable without any user-installed plugins", async () => {
  render(page());
  expect(screen.getByText("Knowledge")).toBeTruthy();
  expect(screen.getByText(/project overrides for new artifacts/)).toBeTruthy();
  expect(screen.getByText(/project overrides for new workflow documents/)).toBeTruthy();
  expect(screen.getByText(/new schedules.*Project Settings/)).toBeTruthy();
  for (const { id } of storage) {
    fireEvent.click(screen.getByTestId("settings-feature-" + id).querySelector("button")!);
    expect(fixture.push).toHaveBeenLastCalledWith(
      buildPluginSettingsRoute("selected", "otto-" + id, id),
    );
  }
  expect(fixture.invoke).not.toHaveBeenCalled();
});
test.each(storage)(
  "$name reads the selected host's saved default from its Settings route",
  async ({ id, method, control }) => {
    render(route(id));
    await waitFor(() =>
      expect(fixture.invoke).toHaveBeenCalledWith("otto-" + id, method, { hostId: "selected" }),
    );
    const selector = await screen.findByRole("button", { name: control });
    expect(selector.getAttribute("aria-disabled")).not.toBe("true");
    expect(fixture.invoke).toHaveBeenCalledTimes(1);
  },
);

test("storage links require the selected host's feature and registered screen", async () => {
  fixture.features.delete("ottoArtifacts");
  fixture.plugins.set("otto-workflows", { settingsScreens: [{ id: "other" }] });
  const view = render(page());
  expect(screen.queryByText("Artifacts storage")).toBeNull();
  expect(screen.queryByText("Workflow storage")).toBeNull();
  expect(screen.getByText("Schedules storage")).toBeTruthy();

  fixture.features.delete("pluginSettings");
  view.rerender(page());
  expect(screen.queryByText("Schedules storage")).toBeNull();

  fixture.features.add("pluginSettings");
  view.rerender(page("other-host"));
  expect(screen.queryByText("Schedules storage")).toBeNull();
  expect(fixture.invoke).not.toHaveBeenCalled();
});

test("a mounted storage form waits for a connected, visible, active Settings surface", async () => {
  fixture.invoke.mockResolvedValueOnce({
    ok: true,
    value: { location: "repository", revision: "b".repeat(64) },
  });
  fixture.connected = false;
  const view = render(route("schedules"));
  expect(screen.queryByText("Schedules storage")).toBeNull();
  fixture.connected = true;
  fixture.retained = false;
  view.rerender(route("schedules"));
  const heading = await screen.findByText("Schedules storage");
  expect(fixture.invoke).not.toHaveBeenCalled();

  // An already opened form stays mounted during a disconnect, but coming
  // into view while offline cannot start a settings request.
  fixture.retained = true;
  fixture.connected = false;
  view.rerender(route("schedules"));
  expect(screen.getByText("Connect to this host to open extension settings.")).toBeTruthy();
  expect(screen.getByText("Schedules storage")).toBe(heading);
  expect(fixture.invoke).not.toHaveBeenCalled();

  fixture.connected = true;
  fixture.visible = false;
  view.rerender(route("schedules"));
  expect(screen.getByText("Schedules storage")).toBe(heading);
  expect(fixture.invoke).not.toHaveBeenCalled();

  fixture.visible = true;
  view.rerender(route("schedules"));
  expect(
    await screen.findByRole("button", { name: "Default location: Project folder" }),
  ).toBeTruthy();
  fixture.visible = false;
  view.rerender(route("schedules"));
  expect(fixture.invoke).toHaveBeenCalledTimes(1);
  expect(fixture.invoke).toHaveBeenCalledWith("otto-schedules", "schedules.defaults.read.request", {
    hostId: "selected",
  });
});
