/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  readSchedule,
  readScheduleHistory,
  readScheduleRun,
  type ScheduleRef,
  type ScheduleRunSummary,
} from "@getpaseo/plugin/otto/schedules";
import { ScheduleActivity } from "./activity";
import { createScheduleApi } from "./api";
import { ScheduleDetail } from "./detail";

// Keep the real Schedule result link, navigateToAgent and its route resolver.
// Stop at the navigation boundaries, without opening a workspace or a chat.
const { navigateToWorkspace, navigate, getState } = vi.hoisted(() => ({
  navigateToWorkspace: vi.fn(),
  navigate: vi.fn(),
  getState: vi.fn(() => ({ sessions: {} })),
}));
vi.mock("@/stores/navigation-active-workspace-store", () => ({ navigateToWorkspace }));
vi.mock("@/stores/session-store", () => ({ useSessionStore: { getState } }));
vi.mock("expo-router", () => ({ router: { navigate } }));
vi.mock("../workflows/navigation", () => ({}));
vi.mock("@/utils/confirm-dialog", () => ({}));
vi.mock("@/utils/copy-to-clipboard", () => ({}));
vi.mock("./fields", () => ({ ScheduleChoice: () => null }));
vi.mock("./evidence", () => ({ ScheduleEvidence: () => null }));

beforeEach(() => {
  vi.stubGlobal("React", React);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const ref: ScheduleRef = {
  id: "schedule",
  scope: { hostId: "owning-host", projectId: "project" },
  location: "repository",
  storeKey: "repo:project",
};
const revision = "a".repeat(64);
const latest = "00000000-0000-4000-8000-000000000001";
const earlier = "00000000-0000-4000-8000-000000000002";
function historyRow(id: string, agentId: string | null, workspaceId?: string): ScheduleRunSummary {
  const startedAt = id === "older" ? "2026-01-01T00:00:00Z" : "2026-01-01T01:00:00Z";
  return {
    id,
    agentId,
    workspaceId,
    scheduledFor: startedAt,
    startedAt,
    endedAt: startedAt,
    status: "failed",
    output: null,
    error: "Synthetic failure",
    outputTruncated: false,
    errorTruncated: false,
    requestedTarget: workspaceId
      ? { type: "new-agent", provider: "codex", cwd: "/fixture", title: null }
      : null,
    otto: agentId && workspaceId ? { result: { kind: "chat", agentId, workspaceId } } : undefined,
  };
}

function fixture(runs: ScheduleRunSummary[], archiveOnFinish = false) {
  const target = {
    type: "new-agent",
    config: { provider: "codex", cwd: "/fixture", archiveOnFinish },
  };
  const invokePluginRpc = vi.fn(async (_plugin: string, method: string, input: unknown) => {
    if (method === readSchedule.name)
      return {
        ok: true,
        value: {
          ref,
          revision,
          schedule: {
            id: ref.id,
            name: "Fixture",
            prompt: "Synthetic prompt",
            target,
            cadence: { type: "every", everyMs: 60000 },
            status: "paused",
            createdAt: "now",
            updatedAt: "now",
            nextRunAt: null,
            lastRunAt: runs[0].startedAt,
            pausedAt: "now",
            expiresAt: null,
            maxRuns: null,
          },
        },
      };
    if (method === readScheduleHistory.name)
      return { ok: true, value: { runs, total: runs.length, revision } };
    if (method !== readScheduleRun.name) throw Error("Unexpected operation " + method);
    const { runId } = readScheduleRun.input.parse(input);
    const row = runs.find((item) => item.id === runId);
    if (!row) throw Error("Unknown fixture run");
    const run = { ...row, otto: { ...row.otto, requestedTarget: target } };
    return { ok: true, value: { kind: "inline", run, revision } };
  });
  const api = createScheduleApi({ invokePluginRpc });
  render(
    <ScheduleActivity.Provider value>
      <ScheduleDetail
        api={api}
        reference={ref}
        refreshSignal={0}
        edit={vi.fn()}
        transferred={vi.fn()}
        onDeleted={vi.fn()}
      />
    </ScheduleActivity.Provider>,
  );
  return invokePluginRpc;
}

it.each([
  {
    archiveOnFinish: false,
    index: 0,
    runId: "newer",
    agentId: latest,
    workspaceId: "workspace-one",
  },
  {
    archiveOnFinish: true,
    index: 0,
    runId: "newer",
    agentId: latest,
    workspaceId: "workspace-one",
  },
  {
    archiveOnFinish: false,
    index: 1,
    runId: "older",
    agentId: earlier,
    workspaceId: "workspace-two",
  },
])(
  "opens the $runId run's own chat with no cached agent (archiveOnFinish=$archiveOnFinish)",
  async ({ archiveOnFinish, index, runId, agentId, workspaceId }) => {
    const invoke = fixture(
      [historyRow("newer", latest, "workspace-one"), historyRow("older", earlier, "workspace-two")],
      archiveOnFinish,
    );
    const inspect = await screen.findAllByRole("button", { name: "Inspect full run" });
    fireEvent.click(inspect[index]);
    await screen.findByText("Full run record");
    expect(invoke).toHaveBeenLastCalledWith("otto-schedules", readScheduleRun.name, { ref, runId });
    // Current navigation checks for a moved agent before using the recorded workspace.
    getState.mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "Open chat result" })[index]);
    expect(navigateToWorkspace).toHaveBeenCalledExactlyOnceWith({
      serverId: ref.scope.hostId,
      workspaceId,
      target: { kind: "agent", agentId },
      pin: undefined,
    });
    expect(getState).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([, method]) => method)).toEqual([
      readSchedule.name,
      readScheduleHistory.name,
      readScheduleRun.name,
    ]);
  },
);

it("uses the named host's agent route for an uncached ID-only history row", async () => {
  fixture([historyRow("older", earlier)]);
  fireEvent.click(await screen.findByRole("button", { name: "Open chat result" }));
  expect(navigate).toHaveBeenCalledExactlyOnceWith("/h/owning-host/agent/" + earlier);
  expect(navigateToWorkspace).not.toHaveBeenCalled();
});

it("does not infer a chat from a last-run timestamp without an agent or result", async () => {
  fixture([historyRow("attempt", null)]);
  await screen.findByRole("button", { name: "Inspect full run" });
  expect(screen.queryByRole("button", { name: "Open chat result" })).toBeNull();
});
