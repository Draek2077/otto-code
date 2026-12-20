/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { subscribeToTestPlugin } from "@/otto/plugin-test-fixture";
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import { createArtifact, createArtifactWithEffort } from "@getpaseo/plugin/otto/artifacts";
import type { ProviderSnapshotEntry } from "@getpaseo/protocol/agent-types";
import type { HostFeatureSessionState } from "@/runtime/host-features";
import {
  getAllProviderModelRows,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";
import { ArtifactCreate } from "./create";

const { usePaseo, snapshot, profiles, hostInfo } = vi.hoisted(() => ({
  hostInfo: vi.fn(),
  usePaseo: vi.fn(),
  snapshot: vi.fn(),
  profiles: vi.fn(),
}));
vi.mock("@getpaseo/plugin/client", async (original) => ({
  ...(await original<typeof import("@getpaseo/plugin/client")>()),
  usePaseo,
}));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/utils/copy-to-clipboard", () => ({}));
vi.mock("./source", () => ({ ArtifactSourceDisclosure: () => null }));
vi.mock("@/runtime/host-runtime", () => ({ useHostRuntimeIsConnected: () => true }));
vi.mock("@/stores/session-store", () => ({
  useSessionStore: (select: (state: HostFeatureSessionState) => unknown) =>
    select({ sessions: { host: { serverInfo: hostInfo() } } }),
}));
vi.mock("@/hooks/use-providers-snapshot", () => ({ useProvidersSnapshot: snapshot }));
vi.mock("@/agent-profiles", () => ({ useAgentProfiles: profiles }));
vi.mock("@/hooks/use-form-preferences", () => ({
  useFormPreferences: () => ({ preferences: {}, updatePreferences: async () => {} }),
}));

function choiceButton(key: string, label: string, onClick: () => void, disabled = false) {
  return (
    <button type="button" key={key} disabled={disabled} onClick={onClick}>
      {label}
    </button>
  );
}

// Keep the real model/Profile picker, form, effort field and RPC. Replace popup positioning
// and the full searchable browser with buttons driven by the catalog supplied by the picker.
vi.mock("@/components/combined-model-selector", () => ({
  CombinedModelSelector: ({
    providers,
    onSelect,
    onApplyProfile,
    profiles: profileMenu,
    disabled,
  }: {
    providers: ProviderSelectorProvider[];
    onSelect(provider: string, model: string): void;
    onApplyProfile?(id: string): void;
    profiles?: { rows: { id: string; name: string }[] };
    disabled: boolean;
  }) => (
    <>
      {getAllProviderModelRows(providers).map((row) =>
        choiceButton(
          row.favoriteKey,
          row.modelLabel,
          () => onSelect(row.provider, row.modelId),
          disabled,
        ),
      )}
      {profileMenu?.rows.map((row) =>
        choiceButton(row.id, row.name, () => onApplyProfile?.(row.id), disabled),
      )}
    </>
  ),
}));
vi.mock("@/components/ui/combobox", () => ({
  Combobox: ({
    open,
    options,
    onSelect,
  }: {
    open: boolean;
    options: { id: string; label: string }[];
    onSelect(id: string): void;
  }) =>
    open
      ? options.map((option) => choiceButton(option.id, option.label, () => onSelect(option.id)))
      : null,
}));

function catalog(): ProviderSnapshotEntry[] {
  return [
    {
      provider: "fixture",
      label: "Fixture",
      status: "ready",
      enabled: true,
      models: [
        {
          provider: "fixture",
          id: "supported",
          label: "Reasoner",
          defaultThinkingOptionId: "medium",
          thinkingOptions: [
            { id: "medium", label: "Medium" },
            { id: "custom-deep", label: "Deep reasoning" },
          ],
        },
        { provider: "fixture", id: "plain", label: "Plain" },
      ],
    },
    {
      provider: "other",
      label: "Other",
      status: "ready",
      enabled: true,
      models: [
        {
          provider: "other",
          id: "supported",
          label: "Other reasoner",
          defaultThinkingOptionId: "default",
          thinkingOptions: [
            { id: "default", label: "Endpoint default" },
            { id: "custom-deep", label: "Deep reasoning" },
          ],
        },
      ],
    },
  ];
}
const scope = { hostId: "host", target: { kind: "project" as const, id: "project" } };
const previousHost = {
  status: "server_info",
  serverId: "host",
  version: "0.9.35",
  features: { ottoArtifacts: true, ottoRolePickers: true },
};
const updatedHost = {
  ...previousHost,
  features: { ...previousHost.features, ottoArtifactCreationEffort: true },
};
beforeEach(() => {
  hostInfo.mockReturnValue(updatedHost);
  vi.stubGlobal("React", React);
  usePaseo.mockReturnValue({});
  snapshot.mockReturnValue({ entries: catalog() });
  profiles.mockReturnValue({ profiles: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fixture() {
  const created = vi.fn();
  const invoke = vi.fn(async (method: string, input: unknown) => {
    const contract = [createArtifact, createArtifactWithEffort].find((rpc) => rpc.name === method);
    if (!contract) throw new Error("Unexpected RPC");
    const parsed = contract.input.parse(input);
    return {
      ok: true,
      value: {
        name: parsed.name,
        description: parsed.description,
        projectId: "project",
        id: "report",
        status: "generating",
        location: "repository",
        starred: false,
        revision: "a".repeat(64),
        createdAt: "now",
        updatedAt: "now",
        error: null,
        repairAvailable: false,
        previewAvailable: false,
        hasData: false,
        source: null,
        provider: parsed.selection?.provider ?? null,
        model: parsed.selection?.model ?? null,
      },
    };
  });
  const form = () => (
    <PluginRpcProvider invoke={invoke} subscribe={subscribeToTestPlugin}>
      <ArtifactCreate scope={scope} active created={created} close={vi.fn()} />
    </PluginRpcProvider>
  );
  const view = render(form());
  fireEvent.change(screen.getByLabelText("Artifact name"), { target: { value: "Report" } });
  fireEvent.change(screen.getByLabelText("Describe the artifact"), {
    target: { value: "Build a report" },
  });
  const submit = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create artifact" }));
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    const [method, input] = invoke.mock.calls[0];
    const parsed = createArtifact.input.parse(input);
    expect(method).toBe(
      parsed.selection?.thinkingOptionId ? createArtifactWithEffort.name : createArtifact.name,
    );
    return parsed;
  };
  return {
    submit,
    invoke,
    rerender: () => view.rerender(form()),
    hide: () => view.rerender(<div />),
  };
}
function choose(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}
it("offers the selected model's advertised effort and sends its exact ID through create", async () => {
  const { submit } = fixture();
  expect(screen.queryByText("Effort")).toBeNull();
  choose("Reasoner");
  expect(screen.getByText("Effort")).toBeTruthy();
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  expect((await submit()).selection).toEqual({
    provider: "fixture",
    model: "supported",
    thinkingOptionId: "custom-deep",
  });
});

it("leaves effort to the provider when no explicit choice is made", async () => {
  const { submit } = fixture();
  choose("Reasoner");
  expect(screen.getByRole("button", { name: "Effort (Provider default)" })).toBeTruthy();
  expect((await submit()).selection).toEqual({ provider: "fixture", model: "supported" });
});

it("drops effort on model changes and hides it on models without options", async () => {
  const { submit } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  choose("Plain");
  expect(screen.queryByText("Effort")).toBeNull();
  expect((await submit()).selection).toEqual({ provider: "fixture", model: "plain" });
});

it("resets effort across providers with the same model ID and offers one endpoint default", async () => {
  const { submit } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  choose("Other reasoner");
  choose("Effort (Endpoint default)");
  expect(screen.queryByRole("button", { name: "Provider default" })).toBeNull();
  choose("Deep reasoning");
  choose("Effort (Deep reasoning)");
  choose("Endpoint default");
  expect((await submit()).selection).toEqual({ provider: "other", model: "supported" });
});

it("defers to an Artificer Profile even after an explicit effort on that same model", async () => {
  profiles.mockReturnValue({
    profiles: [
      {
        id: "artist",
        name: "Artist",
        roles: ["artificer"],
        provider: "fixture",
        model: "supported",
        thinkingOptionId: "medium",
      },
    ],
  });
  const { submit } = fixture();
  expect(screen.queryByText("Effort")).toBeNull();
  choose("Use host generation defaults");
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  choose("Artist");
  expect(screen.queryByText("Effort")).toBeNull();
  expect((await submit()).selection).toEqual({
    provider: "fixture",
    model: "supported",
    profileId: "artist",
  });
});

it("keeps the draft's explicit choice across remounts and clears it for host defaults", async () => {
  const { submit, hide, rerender } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  choose("Keep draft and close");
  hide();
  rerender();
  expect(screen.getByRole("button", { name: "Effort (Deep reasoning)" })).toBeTruthy();
  choose("Use host generation defaults");
  expect(screen.queryByText("Effort")).toBeNull();
  expect(await submit()).toStrictEqual({ scope, name: "Report", description: "Build a report" });
});

it("holds a stale draft choice until it returns or the user chooses a replacement", async () => {
  const { submit, invoke, rerender } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  snapshot.mockReturnValue({ entries: undefined, isLoading: true });
  rerender();
  choose("Create artifact");
  expect(invoke).not.toHaveBeenCalled();
  snapshot.mockReturnValue({ entries: catalog() });
  rerender();
  expect(screen.getByRole("button", { name: "Effort (Deep reasoning)" })).toBeTruthy();
  const reduced = catalog();
  reduced[0].models![0].thinkingOptions = [];
  snapshot.mockReturnValue({ entries: reduced });
  rerender();
  expect(screen.getByText(/The selected effort is unavailable/)).toBeTruthy();
  choose("Create artifact");
  expect(invoke).not.toHaveBeenCalled();
  choose("Effort (Select effort)");
  choose("Provider default");
  expect(screen.queryByText("Effort")).toBeNull();
  expect((await submit()).selection).toEqual({ provider: "fixture", model: "supported" });
});

it("keeps ordinary creation available without offering manual effort on an older Artifacts host", async () => {
  hostInfo.mockReturnValue(previousHost);
  const { submit } = fixture();
  choose("Reasoner");
  expect(screen.queryByText("Effort")).toBeNull();
  expect(screen.getByText("Update the host to choose artifact effort.")).toBeTruthy();
  expect((await submit()).selection).toEqual({ provider: "fixture", model: "supported" });
});

it("retains an explicit draft if support disappears and restores it when the host advertises support again", async () => {
  const { submit, invoke, hide, rerender } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  hide();
  for (const info of [
    previousHost,
    null,
    { ...updatedHost, features: { ...updatedHost.features, ottoArtifactCreationEffort: false } },
  ]) {
    hostInfo.mockReturnValue(info);
    rerender();
    expect(
      screen.getByText(/Update the host to use the draft’s effort \(Deep reasoning\)/),
    ).toBeTruthy();
    choose("Create artifact");
    expect(invoke).not.toHaveBeenCalled();
  }
  hostInfo.mockReturnValue(updatedHost);
  rerender();
  expect(await submit()).toMatchObject({
    name: "Report",
    description: "Build a report",
    selection: { thinkingOptionId: "custom-deep" },
  });
});

it("only drops a retained effort on an older host after an explicit reset", async () => {
  const { submit, rerender } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  hostInfo.mockReturnValue(previousHost);
  rerender();
  choose("Use provider default");
  expect((await submit()).selection).toEqual({ provider: "fixture", model: "supported" });
});

it("never retries an unacknowledged explicit creation as ordinary creation", async () => {
  const { invoke } = fixture();
  choose("Reasoner");
  choose("Effort (Provider default)");
  choose("Deep reasoning");
  invoke.mockRejectedValueOnce(new Error("Unknown RPC after reconnect"));
  choose("Create artifact");
  await screen.findByText(/Creation could not be acknowledged/);
  choose("Create artifact");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][0]).toBe(createArtifactWithEffort.name);
  expect(screen.getByRole("button", { name: "Effort (Deep reasoning)" })).toBeTruthy();
});

it("keeps Profiles and host defaults on the ordinary creation method without effort support", async () => {
  hostInfo.mockReturnValue(previousHost);
  profiles.mockReturnValue({
    profiles: [
      {
        id: "artist",
        name: "Artist",
        roles: ["artificer"],
        provider: "fixture",
        model: "supported",
        thinkingOptionId: "medium",
      },
    ],
  });
  const first = fixture();
  expect(screen.queryByText(/Update the host/)).toBeNull();
  expect((await first.submit()).selection).toEqual({
    provider: "fixture",
    model: "supported",
    profileId: "artist",
  });
  first.hide();
  const second = fixture();
  choose("Use host generation defaults");
  expect((await second.submit()).selection).toBeUndefined();
});
