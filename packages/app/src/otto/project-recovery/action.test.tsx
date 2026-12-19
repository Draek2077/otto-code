/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useSessionStore } from "@/stores/session-store";
import { WorkspaceDirectoryReplica } from "@/runtime/directory-sync/workspace-replica";
import { buildWorkspaceStructureProjects } from "@/projects/workspace-structure";
import { buildSidebarProjectRowModel } from "@/utils/sidebar-project-row-model";
import {
  ActiveWorkspaceRecovery,
  SidebarProjectRecovery,
  WorkspaceProjectRecovery,
} from "./action";
import { useWorkspace } from "@/stores/session-store-hooks";

const runtime = vi.hoisted(() => ({
  online: true,
  supported: true,
  local: false,
  invokePluginRpc: vi.fn(),
  refreshWorkspaceDirectory: vi.fn(),
  pick: vi.fn(),
}));
vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => runtime,
  useHostRuntimeIsConnected: () => runtime.online,
  useHostRuntimeClient: () => runtime,
}));
vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (_id: string, feature: string) =>
    runtime.supported && feature === "ottoProjectRecovery",
}));
vi.mock("@/hooks/use-is-local-daemon", () => ({ useIsLocalDaemon: () => runtime.local }));
vi.mock("@/desktop/pick-directory", () => ({ pickDirectory: runtime.pick }));
vi.mock("@/components/adaptive-modal-sheet", async () => ({
  ...(await import("@/components/adaptive-text-input")),
  AdaptiveModalSheet: ({ children }: React.PropsWithChildren) => <section>{children}</section>,
}));
const host = "fixture",
  id = "p";
const project = {
  projectDisplayName: "Example",
  projectId: id,
  projectKey: "group",
  projectRootPath: "/old",
  projectKind: "git" as const,
};
const action = () => screen.getByText("Offline · Reconnect…");
const submit = () => screen.getByText("Reconnect project");
const pathField = () => screen.getByRole<HTMLInputElement>("textbox");
const panel = <WorkspaceProjectRecovery serverId={host} projectId={id} />;
let replica: WorkspaceDirectoryReplica;
beforeEach(() => {
  vi.stubGlobal("React", React);
  runtime.online = true;
  runtime.supported = true;
  runtime.local = false;
  const store = useSessionStore.getState();
  store.initializeSession(host, null as unknown as DaemonClient);
  replica = new WorkspaceDirectoryReplica(host);
  replica.applyDelta({ kind: "upsert", project: { ...project, projectOffline: true } });
});
afterEach(() => {
  cleanup();
  useSessionStore.getState().clearSession(host);
  vi.resetAllMocks();
});
afterAll(() => vi.unstubAllGlobals());

test("the sidebar targets only the missing placement of an empty grouped project, even when collapsed", () => {
  const session = useSessionStore.getState().sessions[host]!;
  const [group] = buildWorkspaceStructureProjects({
    sessions: [
      { serverId: host, projects: session.projects.values(), workspaces: [] },
      { serverId: "peer", projects: [{ ...project, projectCustomName: null }], workspaces: [] },
    ],
  });
  expect(group!.hosts.find((h) => h.serverId === host)?.projectOffline).toBe(true);
  const model = buildSidebarProjectRowModel({
    project: { ...group!, workspaces: [] },
    collapsed: true,
    preferredServerId: host,
  });
  expect(model.trailingAction).toMatchObject({
    kind: "new_workspace",
    target: { serverId: "peer" },
  });
  render(<SidebarProjectRecovery hosts={group!.hosts} badges={new Map()} />);
  fireEvent.click(action());
  expect(pathField().value).toBe("/old");
  expect(screen.queryByText("Browse…")).toBeNull();
  fireEvent.click(screen.getByText("Cancel"));
  expect(runtime.invokePluginRpc).not.toHaveBeenCalled();
});

test("keeps host outages and unsupported clients separate, and clears temporary folder outages from a real project delta", () => {
  runtime.online = false;
  const view = render(<WorkspaceProjectRecovery serverId={host} projectId={id} />);
  expect(screen.queryByText("Offline · Reconnect…")).toBeNull();
  runtime.online = true;
  runtime.supported = false;
  view.rerender(<WorkspaceProjectRecovery serverId={host} projectId={id} />);
  expect(screen.queryByText("Offline · Reconnect…")).toBeNull();
  runtime.supported = true;
  view.rerender(panel);
  fireEvent.click(action());
  act(() => {
    replica.applyDelta({ kind: "upsert", project });
  });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText("Offline · Reconnect…")).toBeNull();
  expect(runtime.invokePluginRpc).not.toHaveBeenCalled();
});

test("local browse only fills the field, then one explicit submit checks the old path and waits for a host update", async () => {
  runtime.local = true;
  runtime.pick.mockResolvedValue("/new");
  let finish!: (result: unknown) => void;
  runtime.invokePluginRpc.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(panel);
  fireEvent.click(action());
  await act(async () => {
    fireEvent.click(screen.getByText("Browse…"));
  });
  expect(pathField().value).toBe("/new");
  expect(runtime.invokePluginRpc).not.toHaveBeenCalled();
  fireEvent.click(submit());
  fireEvent.click(submit());
  expect(runtime.invokePluginRpc).toHaveBeenCalledExactlyOnceWith(
    "otto-workspace-git",
    "project.root.relocate.request",
    { hostId: host, projectId: id, expectedRootPath: "/old", rootPath: "/new" },
  );
  await act(async () => finish({ ok: true, value: { projectId: id, rootPath: "/new" } }));
  expect(runtime.refreshWorkspaceDirectory).toHaveBeenCalledExactlyOnceWith({ serverId: host });
  act(() => {
    replica.applyDelta({ kind: "upsert", project: { ...project, projectRootPath: "/new" } });
  });
  expect(screen.queryByText("Offline · Reconnect…")).toBeNull();
});

test("definitive validation preserves input while an ambiguous transport result offers only a read", async () => {
  runtime.invokePluginRpc
    .mockResolvedValueOnce({ ok: false, error: { kind: "failed", message: "Missing child" } })
    .mockRejectedValueOnce(new Error("response lost"));
  render(panel);
  fireEvent.click(action());
  fireEvent.change(pathField(), { target: { value: "   " } });
  fireEvent.click(submit());
  expect(runtime.invokePluginRpc).not.toHaveBeenCalled();
  fireEvent.change(pathField(), { target: { value: "/moved" } });
  await act(async () => {
    fireEvent.click(submit());
  });
  expect(screen.getByText("Missing child")).toBeTruthy();
  expect(pathField().value).toBe("/moved");
  await act(async () => {
    fireEvent.click(submit());
  });
  expect(screen.queryByText("Reconnect project")).toBeNull();
  fireEvent.click(screen.getByText("Check status"));
  expect(runtime.invokePluginRpc).toHaveBeenCalledTimes(2);
  expect(runtime.refreshWorkspaceDirectory).toHaveBeenCalledTimes(2);
});

test("a late failure cannot leak into a new root selection", async () => {
  let reject!: (reason: Error) => void;
  runtime.invokePluginRpc.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  render(panel);
  fireEvent.click(action());
  fireEvent.click(submit());
  act(() => {
    replica.applyDelta({
      kind: "upsert",
      project: { ...project, projectRootPath: "/other", projectOffline: true },
    });
  });
  fireEvent.click(action());
  await act(async () => reject(new Error("late failure")));
  expect(pathField().value).toBe("/other");
  expect(screen.queryByText("Check status")).toBeNull();
});

test("the existing workspace observes the moved directory without replacing its open draft", () => {
  const workspace = {
    ...project,
    id: "workspace",
    workspaceDirectory: "/old/child",
    workspaceKind: "directory" as const,
    name: "Child",
    status: "done" as const,
    activityAt: null,
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    scripts: [],
  };
  replica.applyDelta({ kind: "upsert", workspace });
  function FixtureWorkspace() {
    const current = useWorkspace(host, workspace.id);
    return (
      <>
        <ActiveWorkspaceRecovery serverId={host} workspace={current} />
        <input aria-label="Open draft" />
        <span>{current?.workspaceDirectory}</span>
      </>
    );
  }
  render(<FixtureWorkspace />);
  const draft = screen.getByLabelText<HTMLInputElement>("Open draft");
  fireEvent.change(draft, { target: { value: "keep my draft" } });
  fireEvent.click(action());
  act(() => {
    replica.applyDelta({ kind: "upsert", project: { ...project, projectRootPath: "/new" } });
    replica.applyDelta({
      kind: "upsert",
      workspace: { ...workspace, projectRootPath: "/new", workspaceDirectory: "/new/child" },
    });
  });
  expect(screen.queryByText("Offline · Reconnect…")).toBeNull();
  expect(screen.getByText("/new/child")).toBeTruthy();
  expect(screen.getByLabelText("Open draft")).toBe(draft);
  expect(draft.value).toBe("keep my draft");
  expect(runtime.invokePluginRpc).not.toHaveBeenCalled();
});
