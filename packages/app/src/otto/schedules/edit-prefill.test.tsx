/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  readSchedule,
  readScheduleHistory,
  ScheduleDocument,
} from "@getpaseo/plugin/otto/schedules";
import { deferred } from "../workflows/test-fixtures";
import { OttoSchedulesEntry } from "./screen";

const { invokePluginRpc, confirmDialog, library, hosts } = vi.hoisted(() => ({
  invokePluginRpc: vi.fn(),
  confirmDialog: vi.fn(),
  library: vi.fn(),
  hosts: [{ serverId: "host", label: "Fixture" }],
}));
vi.mock("./use-library", () => ({ useScheduleLibrary: library }));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => hosts,
  useHostRuntimeConnectionStatuses: () => new Map([["host", "online"]]),
  getHostRuntimeStore: () => ({ getClient: () => ({ invokePluginRpc }) }),
}));
vi.mock("@/runtime/host-features", () => ({
  useHostFeatureAvailabilityMap: () => new Map([["host", true]]),
  useHostFeatureMap: () => new Map(),
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({
    projects: [
      {
        viewKey: "project",
        hosts: [
          {
            serverId: "host",
            serverName: "Fixture",
            projectId: "project",
            projectName: "Project",
            workspaces: [],
            repoRoot: "/fixture",
            isOnline: true,
          },
        ],
      },
    ],
  }),
}));
vi.mock("@/hooks/use-aggregated-agents", () => ({ useAggregatedAgents: () => ({ agents: [] }) }));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog }));
vi.mock("@/utils/copy-to-clipboard", () => ({}));
vi.mock("@/components/headers/menu-header", () => ({ MenuHeader: () => null }));
vi.mock("@/components/hosts/host-filter", () => ({}));
vi.mock("@/components/hosts/host-picker", () => ({ ALL_HOSTS_OPTION_ID: "all" }));
vi.mock("@/components/ui/search-field", () => ({ SearchField: () => null }));
vi.mock("@/components/ui/select-field", () => ({ SelectField: () => null }));
vi.mock("@/components/ui/switch", () => ({ Switch: () => null }));
vi.mock("@/components/schedules/cadence-editor", () => ({ CadenceEditor: () => null }));
vi.mock("./legacy-list", () => ({}));
vi.mock("./target-fields", () => ({ ScheduleTargetFields: () => null }));
vi.mock("./storage", () => ({}));
vi.mock("./transfer", () => ({}));
vi.mock("./evidence", () => ({ ScheduleEvidence: () => null }));
vi.mock("./result-link", () => ({}));

// Keep both editors, their form models, FormTextInput and the web editing surface.
vi.mock("@/components/adaptive-modal-sheet", async () => ({
  ...(await import("@/components/adaptive-text-input")),
  AdaptiveModalSheet: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/stores/session-store", async () => ({
  useSessionStore: (await import("zustand")).create(() => ({ sessions: {} })),
}));
vi.mock("@/hooks/use-form-preferences", () => ({
  useFormPreferences: () => ({ preferences: {} }),
}));
vi.mock("@/hooks/use-schedule-mutations", () => ({ useScheduleMutations: () => ({}) }));
vi.mock("@/hooks/use-providers-snapshot", () => ({ useProvidersSnapshot: () => ({}) }));
vi.mock("@/otto/agent-profiles/use-role-picker", () => ({ useRolePicker: () => ({}) }));
vi.mock("@/components/combined-model-selector", () => ({ CombinedModelSelector: () => null }));
vi.mock("@/components/provider-icons", () => ({}));
vi.mock("@/components/ui/combobox", () => ({}));

beforeEach(() => {
  vi.stubGlobal("React", React);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function record(id: string, projectId: string | null = "project") {
  return ScheduleDocument.parse({
    ref: {
      id,
      scope: { hostId: "host", projectId },
      location: projectId ? "repository" : "legacy",
      storeKey: projectId ?? "host",
    },
    revision: "a".repeat(64),
    schedule: {
      id,
      name: "Saved " + id,
      prompt: "Full prompt for " + id + "\nSecond line.",
      target: { type: "new-agent", config: { provider: "codex", cwd: "/fixture" } },
      cadence: { type: "every", everyMs: 60000 },
      status: "paused",
      createdAt: "now",
      updatedAt: "now",
      pausedAt: "now",
      nextRunAt: null,
      lastRunAt: null,
      maxRuns: null,
      expiresAt: null,
    },
  });
}
function Legacy(): never {
  throw new Error("Expected the owned Schedules surface");
}
function mount(records: ScheduleDocument[]) {
  const items = records.map(({ ref, schedule }) => ({
    ref,
    name: schedule.name,
    promptPreview: "Preview only",
    status: schedule.status,
    target: { type: "new-agent" },
    cadence: schedule.cadence,
    nextRunAt: null,
    runCount: 0,
  }));
  const publish = (version: number) =>
    library.mockReturnValue({
      page: { data: { items, total: items.length, version, diagnostics: [] } },
    });
  publish(1);
  const read = vi.fn(async (id: string) => ({
    ok: true,
    value: records.find((r) => r.ref.id === id),
  }));
  invokePluginRpc.mockImplementation(async (_plugin: string, method: string, input: unknown) => {
    if (method === readSchedule.name) return read(readSchedule.input.parse(input).id);
    if (method === readScheduleHistory.name)
      return { ok: true, value: { runs: [], total: 0, revision: "a".repeat(64) } };
    throw new Error("Unexpected operation " + method);
  });
  const view = render(<OttoSchedulesEntry Legacy={Legacy} />);
  return {
    read,
    refresh() {
      publish(2);
      view.rerender(<OttoSchedulesEntry Legacy={Legacy} />);
    },
  };
}
async function open(id: string) {
  const card = screen.getByTestId("otto-schedule-" + id);
  await act(async () => {
    fireEvent.click(within(card).getByRole("button", { name: "Open Schedule" }));
  });
}
function edit() {
  fireEvent.click(screen.getByRole("button", { name: "Edit or repair target" }));
}
function expectFields(name: string, prompt: string) {
  expect(screen.getByTestId<HTMLInputElement>("schedule-name-input").value).toBe(name);
  expect(screen.getByTestId<HTMLTextAreaElement>("schedule-prompt-input").value).toBe(prompt);
}

it.each([
  { project: "project", nameLabel: "Name" },
  { project: null, nameLabel: "Schedule name" },
])(
  "prefills the named paused Schedule from the complete detail (project=$project)",
  async ({ project, nameLabel }) => {
    const saved = record("nightly", project);
    mount([saved]);
    await open("nightly");
    edit();
    expect(screen.getByRole("textbox", { name: nameLabel })).toBe(
      screen.getByTestId("schedule-name-input"),
    );
    expectFields("Saved nightly", "Full prompt for nightly\nSecond line.");
  },
);

it("keeps Edit closed when the host returns another schedule instead of the requested document", async () => {
  const { read } = mount([record("first")]);
  read.mockResolvedValue({ ok: true, value: record("other") });
  await open("first");
  expect(screen.getByText(/The host response could not be validated/)).toBeTruthy();
  edit();
  expect(screen.queryByTestId("schedule-name-input")).toBeNull();
  expect(screen.queryByTestId("schedule-prompt-input")).toBeNull();
});

it("waits for the selected document and ignores an older read after switching", async () => {
  const first = record("first");
  const { read } = mount([first, record("second")]);
  const pending = deferred<{ ok: boolean; value: ScheduleDocument }>();
  read.mockReturnValueOnce(pending.promise);
  await open("first");
  expect(read).toHaveBeenCalledWith("first");
  edit();
  expect(screen.queryByTestId("schedule-name-input")).toBeNull();
  await open("second");
  edit();
  expectFields("Saved second", "Full prompt for second\nSecond line.");
  await act(async () => pending.resolve({ ok: true, value: first }));
  expectFields("Saved second", "Full prompt for second\nSecond line.");
});

it("keeps both unsaved fields on refresh and canceled switching, then seeds the confirmed selection", async () => {
  const view = mount([record("first"), record("second")]);
  await open("first");
  edit();
  fireEvent.change(screen.getByTestId("schedule-name-input"), { target: { value: "Local name" } });
  fireEvent.change(screen.getByTestId("schedule-prompt-input"), {
    target: { value: "Local prompt" },
  });
  view.refresh();
  confirmDialog.mockResolvedValueOnce(false);
  await open("second");
  expect(confirmDialog).toHaveBeenCalledTimes(1);
  expectFields("Local name", "Local prompt");
  confirmDialog.mockResolvedValueOnce(true);
  await open("second");
  edit();
  expectFields("Saved second", "Full prompt for second\nSecond line.");
});
