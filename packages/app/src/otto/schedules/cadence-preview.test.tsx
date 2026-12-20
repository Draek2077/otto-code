/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { previewScheduleCadence, ScheduleDocument } from "@getpaseo/plugin/otto/schedules";
import { ScheduleActivity } from "./activity";
import { createScheduleApi } from "./api";
import { ScheduleEditor } from "./editor";
import { createScheduleSources } from "./sources";

vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/ui/select-field", () => ({ SelectField: () => null }));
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
    return <button type="button" aria-label={accessibilityLabel} onClick={toggle} />;
  },
}));
vi.mock("@/utils/confirm-dialog", () => ({}));
vi.mock("./target-fields", () => ({ ScheduleTargetFields: () => null }));

beforeEach(() => {
  vi.stubGlobal("React", React);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const scope = { hostId: "host", projectId: "project" };
const cadence = { type: "cron", expression: "0 9 * * 1", timezone: "UTC" };
const next = ["2026-11-09T09:00:00.000Z", "2026-11-16T09:00:00.000Z", "2026-11-23T09:00:00.000Z"];
const project = {
  projectId: scope.projectId,
  label: "Project",
  target: {
    optionId: "fixture",
    serverId: scope.hostId,
    serverName: "Host",
    projectViewKey: "project",
    projectName: "Project",
    cwd: "/fixture",
    isGit: false,
  },
  supportsWorkspaceMultiplicity: false,
  workspaces: [],
};
function mount(document: ScheduleDocument | null = null) {
  const invokePluginRpc = vi.fn(async (_plugin: string, method: string, _input: unknown) => {
    if (method !== previewScheduleCadence.name) throw new Error("Unexpected operation " + method);
    return { ok: true, value: { from: "2026-11-08T00:00:00.000Z", next, timezone: "UTC" } };
  });
  render(
    <ScheduleActivity.Provider value>
      <ScheduleEditor
        api={createScheduleApi({ invokePluginRpc })}
        sources={createScheduleSources({ invokePluginRpc })}
        project={project}
        document={document}
        agents={[]}
        saved={vi.fn()}
        close={vi.fn()}
      />
    </ScheduleActivity.Provider>,
  );
  return invokePluginRpc;
}

function setMaxRuns(value: string) {
  fireEvent.change(screen.getByLabelText("Max runs"), { target: { value } });
}
async function preview() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Preview cadence" }));
  });
  expect(screen.getByText("Cadence preview · UTC")).toBeTruthy();
}
function expectDates(count: number) {
  const shown = next.filter((time) =>
    screen.queryByText(new Date(time).toLocaleString(undefined, { timeZone: "UTC" })),
  );
  expect(shown).toEqual(next.slice(0, count));
}

it("shows only the first Monday for Max runs 1 without changing the host cadence request", async () => {
  const invoke = mount();
  fireEvent.change(screen.getByLabelText("Cron expression"), {
    target: { value: cadence.expression },
  });
  setMaxRuns("1");
  await preview();
  expectDates(1);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("otto-schedules", previewScheduleCadence.name, {
    scope,
    cadence,
  });
  expect(screen.getByText(/expiry/i)).toBeTruthy();
  expect(screen.getByText(/Automatic runs stop after 1 attempt in total/)).toBeTruthy();
});

it("caps dates locally, restores all three when uncapped and clears a changed cadence", async () => {
  const invoke = mount();
  fireEvent.change(screen.getByLabelText("Cron expression"), {
    target: { value: cadence.expression },
  });
  await preview();
  expectDates(3);
  expect(screen.getByText("No run limit is set.")).toBeTruthy();
  setMaxRuns("10");
  expectDates(3);
  setMaxRuns("2");
  expectDates(2);
  expect(screen.getByText(/Automatic runs stop after 2 attempts in total/)).toBeTruthy();
  for (const invalid of ["0", "-1", "1.5", "abc"]) {
    setMaxRuns(invalid);
    expectDates(0);
    expect(screen.getByText(/Enter a positive whole number for Max runs/)).toBeTruthy();
    expect(screen.queryByText(/Automatic runs stop|No run limit is set/)).toBeNull();
  }
  setMaxRuns("");
  expectDates(3);
  expect(screen.getByText("No run limit is set.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Cron expression"), { target: { value: "0 9 * * 2" } });
  expect(screen.queryByText("Cadence preview · UTC")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("reserves the first attempt when Run once after saving is selected", async () => {
  const invoke = mount();
  setMaxRuns("1");
  await preview();
  const toggle = screen.getByRole("button", { name: "Run once after saving" });
  fireEvent.click(toggle);
  expectDates(0);
  expect(screen.getByText("After saving")).toBeTruthy();
  setMaxRuns("2");
  expectDates(1);
  fireEvent.click(toggle);
  expectDates(2);
  expect(screen.queryByText("After saving")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
});

function existing(finishedRunCount?: number) {
  const origin = { scope, location: "repository", storeKey: "repo:project" };
  const id = "weekly";
  return ScheduleDocument.parse({
    ref: { ...origin, id },
    revision: "a".repeat(64),
    finishedRunCount,
    schedule: {
      id,
      name: "Weekly",
      prompt: "Fixture",
      cadence,
      maxRuns: 1,
      expiresAt: null,
      target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
      status: "active",
      createdAt: "before",
      updatedAt: "before",
      lastRunAt: "before",
      pausedAt: null,
      nextRunAt: null,
      otto: { ...origin, version: 1, history: { count: 1, height: 0, root: "b".repeat(64) } },
    },
  });
}

it("subtracts the saved lifetime count once, even when recent and archived attempts coexist", async () => {
  const invoke = mount(existing(3));
  await preview();
  expectDates(0);
  expect(screen.getByText(/Run limit reached/)).toBeTruthy();
  setMaxRuns("3");
  expectDates(0);
  setMaxRuns("4");
  expectDates(1);
  expect(screen.getByText(/3 finished/)).toBeTruthy();
  setMaxRuns("5");
  expectDates(2);
  setMaxRuns("");
  expectDates(3);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("uses archived attempts only as a lower bound when an older host omits the count", async () => {
  mount(existing());
  await preview();
  expectDates(0);
  expect(screen.getByText(/Run limit reached/)).toBeTruthy();
  setMaxRuns("3");
  expectDates(2);
  expect(screen.getByText(/full attempt count is unavailable/)).toBeTruthy();
  expect(screen.queryByText(/2 remaining/i)).toBeNull();
});
