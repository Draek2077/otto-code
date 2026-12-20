import { createTempDir, removeTempDir } from "../../../test-utils/temp-dir.js";
import { afterEach, expect, test, vi } from "vitest";
import { mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { AgentManager } from "../../agent/agent-manager.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import {
  FileBackedProjectRegistry,
  FileBackedWorkspaceRegistry,
  createPersistedProjectRecord,
  createPersistedWorkspaceRecord,
} from "../../workspace-registry.js";
import { AgentStorage, parseStoredAgentRecord } from "../../agent/agent-storage.js";
import { relocateProject } from "@getpaseo/plugin/otto/workspace-git";
import { createProjectRecovery } from "./recovery.js";
import { describeProjectOffline, isProjectOffline, observeProjectRoots } from "./availability.js";
import { prepareChatSet } from "./sessions.js";
import { DirectorySyncService } from "../../directory-sync/index.js";
import { WorkspaceReconciliationService } from "../../workspace-reconciliation-service.js";
import { WorkspaceProjectDescriptorPayloadSchema } from "@getpaseo/protocol/messages";
import { invokeOttoBuiltin } from "../plugin-rpc.js";

const scratch: string[] = [];
afterEach(async () => {
  for (const dir of scratch.splice(0)) await removeTempDir(dir);
});
const stamp = "2026-01-01T00:00:00.000Z";
const times = { createdAt: stamp, updatedAt: stamp };
async function fixture() {
  const home = await createTempDir(join(tmpdir(), "otto-reconnect-"), { cleanup: "manual" });
  scratch.push(home);
  const old = join(home, "before"),
    next = join(home, "after");
  await mkdir(join(old, "child"), { recursive: true });
  const logger = createTestLogger();
  const open = () => ({
    projects: new FileBackedProjectRegistry(join(home, "projects.json"), logger),
    workspaces: new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger),
    agents: new AgentStorage(join(home, "agents"), logger),
  });
  const stores = open();
  await stores.agents.initialize();
  const project = createPersistedProjectRecord({
    projectId: "p",
    rootPath: old,
    kind: "non_git",
    displayName: "Fixture",
    ...times,
  });
  await stores.projects.upsert(project);
  const workspace = createPersistedWorkspaceRecord({
    projectId: "p",
    workspaceId: "w",
    cwd: join(old, "child"),
    kind: "directory",
    displayName: "Child",
    ...times,
  });
  await stores.workspaces.upsert(workspace);
  const chat = parseStoredAgentRecord({
    id: "chat",
    workspaceId: "w",
    cwd: workspace.cwd,
    provider: "codex",
    title: "Keep",
    labels: { test: "one" },
    persistence: { provider: "codex", sessionId: "saved", metadata: { cwd: workspace.cwd } },
    ...times,
  });
  await stores.agents.upsert(chat);
  const publish = vi.fn(async () => {});
  const prepare = vi.fn(async (_ids: ReadonlySet<string>, run: () => Promise<void>) => run());
  const host = createProjectRecovery({ home, hostId: "host", ...stores, publish, prepare });
  const request = { hostId: "host", projectId: "p", expectedRootPath: old, rootPath: next };
  const relocate = (overrides: Partial<typeof request> = {}) =>
    host.invoke(relocateProject.name, { ...request, ...overrides });
  return {
    home,
    old,
    next,
    open,
    project,
    workspace,
    chat,
    ...stores,
    publish,
    prepare,
    host,
    request,
    relocate,
  };
}

test("a temporary outage clears on return, while a release Offline record needs explicit confirmation", async () => {
  const f = await fixture();
  const updates = vi.fn();
  const watch = observeProjectRoots(f.projects, updates);
  await watch.scan();
  await rename(f.old, f.next);
  await watch.scan();
  expect(await isProjectOffline(f.project)).toBe(true);
  await rename(f.next, f.old);
  await watch.scan();
  expect(await isProjectOffline(f.project)).toBe(false);
  expect(updates).toHaveBeenCalledTimes(2);
  expect(await f.projects.get("p")).toEqual(f.project);
  expect(await f.relocate({ rootPath: f.old })).toMatchObject({ ok: false });
  await f.projects.upsert({ ...f.project, offline: true });
  expect(await isProjectOffline((await f.projects.get("p"))!)).toBe(true);
  expect(await f.relocate({ rootPath: f.old })).toMatchObject({ ok: true });
  expect(await isProjectOffline((await f.projects.get("p"))!)).toBe(false);
});

test("moves only owned paths, retaining identities, archived entries and provider session handles", async () => {
  const f = await fixture();
  const external = join(f.home, "before-other");
  await f.workspaces.upsert({
    ...f.workspace,
    workspaceId: "archived",
    cwd: join(f.old, "gone"),
    archivedAt: stamp,
    worktreeRoot: external,
    mainRepoRoot: f.old,
  });
  await f.agents.upsert({ ...f.chat, id: "external", cwd: external });
  await f.agents.upsert({ ...f.chat, id: "foreign", workspaceId: "elsewhere" });
  await rename(f.old, f.next);
  expect(await f.relocate()).toEqual({ ok: true, value: { projectId: "p", rootPath: f.next } });
  const fresh = f.open();
  expect(await fresh.projects.get("p")).toMatchObject({ rootPath: f.next, projectId: "p" });
  expect(await fresh.workspaces.get("w")).toEqual({ ...f.workspace, cwd: join(f.next, "child") });
  expect(await fresh.workspaces.get("archived")).toMatchObject({
    archivedAt: stamp,
    cwd: join(f.next, "gone"),
    mainRepoRoot: f.next,
    worktreeRoot: external,
  });
  expect(await fresh.agents.get("chat")).toMatchObject({
    title: "Keep",
    cwd: join(f.next, "child"),
    workspaceId: "w",
    labels: f.chat.labels,
    persistence: { sessionId: "saved", metadata: { cwd: join(f.next, "child") } },
  });
  expect((await fresh.agents.get("external"))?.cwd).toBe(external);
  expect((await fresh.agents.get("foreign"))?.cwd).toBe(f.chat.cwd);
  expect(f.publish).toHaveBeenCalledTimes(1);
  expect(await f.relocate()).toMatchObject({ ok: false });
});

test("rejects wrong host, stale root, invalid destinations, missing children and other owners before closing chats", async () => {
  const f = await fixture();
  await rename(f.old, f.next);
  for (const patch of [
    { hostId: "other" },
    { expectedRootPath: f.next },
    { projectId: "unknown" },
    { rootPath: "relative" },
    { rootPath: f.old },
    { rootPath: f.home },
  ]) {
    expect(await f.relocate(patch)).toMatchObject({ ok: false });
  }
  await f.projects.upsert({ ...f.project, projectId: "other", rootPath: f.next });
  expect(await f.relocate()).toMatchObject({ ok: false });
  await f.projects.upsert({ ...f.project, projectId: "other", rootPath: f.home });
  await f.workspaces.upsert({
    ...f.workspace,
    projectId: "other",
    workspaceId: "other",
    cwd: join(f.next, "child"),
  });
  expect(await f.relocate()).toMatchObject({ ok: false });
  expect(f.prepare).not.toHaveBeenCalled();
  expect(await f.projects.get("p")).toEqual(f.project);
  expect(await f.agents.get("chat")).toEqual(f.chat);
});

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function expectPlacement(
  stores: Pick<Fixture, "projects" | "workspaces" | "agents">,
  root: string,
) {
  const cwd = join(root, "child");
  const projects = await stores.projects.list();
  const workspaces = await stores.workspaces.listAll();
  const chats = await stores.agents.listAll();
  expect(projects).toMatchObject([{ projectId: "p", rootPath: root }]);
  expect(workspaces).toMatchObject([{ projectId: "p", workspaceId: "w", cwd }]);
  expect(chats).toMatchObject([
    { id: "chat", workspaceId: "w", cwd, persistence: { sessionId: "saved", metadata: { cwd } } },
  ]);
  return { project: projects[0]!, workspace: workspaces[0]!, chat: chats[0]! };
}

test("A → B → A keeps all identities and rejects delayed metadata from the previous path after each move", async () => {
  const f = await fixture();
  // Keep the same writers and their path history alive for both moves.
  for (const [from, to] of [
    [f.old, f.next],
    [f.next, f.old],
  ] as const) {
    const stale = await expectPlacement(f, from);
    await rename(from, to);
    expect(await f.relocate({ expectedRootPath: from, rootPath: to })).toEqual({
      ok: true,
      value: { projectId: "p", rootPath: to },
    });
    const current = await expectPlacement(f, to);

    // Ordinary metadata writes must still work when the destination is a former root.
    const title = to === f.next ? "At B" : "Back at A";
    await f.projects.upsert({ ...current.project, customName: title });
    await f.workspaces.upsert({ ...current.workspace, title });
    await f.agents.upsert({ ...current.chat, title });
    await expect(f.projects.upsert({ ...stale.project, customName: "Delayed" })).rejects.toThrow(
      "project moved",
    );
    await expect(f.workspaces.upsert({ ...stale.workspace, title: "Delayed" })).rejects.toThrow(
      "project moved",
    );
    await expect(f.agents.upsert({ ...stale.chat, title: "Delayed" })).rejects.toThrow(
      "project moved",
    );

    const saved = await expectPlacement(f.open(), to);
    expect(saved.project.customName).toBe(title);
    expect(saved.workspace.title).toBe(title);
    expect(saved.chat.title).toBe(title);
    expect(await expectPlacement(f, to)).toEqual(saved);
  }
  expect(f.publish).toHaveBeenCalledTimes(2);
});

test.each([false, true])(
  "rolls back partial registry writes and accepts a retry after recovery (interrupted = %s)",
  async (interrupted) => {
    const f = await fixture();
    await rename(f.old, f.next);
    const original = f.projects.withRootRelocation.bind(f.projects);
    let attempts = 0;
    vi.spyOn(f.projects, "withRootRelocation").mockImplementationOnce((run) =>
      original((batch) =>
        run({
          ...batch,
          write: async (updates) => {
            // Interrupt before restoring the project file so startup actually sees B on disk.
            if (interrupted && attempts === 1) throw new Error("synthetic rollback failure");
            await batch.write(updates);
            if (++attempts === 1) throw new Error("synthetic disk failure");
          },
        }),
      ),
    );
    expect(await f.relocate()).toMatchObject({
      ok: false,
      error: {
        message: interrupted
          ? expect.stringContaining("recovery was interrupted")
          : "synthetic disk failure",
      },
    });
    expect(f.publish).not.toHaveBeenCalled();
    const journal = join(f.home, "projects", "root-relocation.json");
    let retryHost = f.host;
    if (interrupted) {
      expect(await readFile(journal, "utf8")).not.toContain("saved");
      await expect(f.projects.upsert(f.project)).rejects.toThrow("blocked");
      expect((await f.open().projects.get("p"))?.rootPath).toBe(f.next);
      retryHost = createProjectRecovery({
        ...f.open(),
        home: f.home,
        hostId: "host",
        prepare: f.prepare,
        publish: f.publish,
      });
      await retryHost.recover();
      await retryHost.recover();
    }
    await expect(readFile(journal)).rejects.toMatchObject({ code: "ENOENT" });
    const fresh = f.open();
    expect(await fresh.projects.get("p")).toEqual(f.project);
    expect(await fresh.workspaces.get("w")).toEqual(f.workspace);
    expect(await fresh.agents.get("chat")).toEqual(f.chat);

    // Reuse the host that rolled back, including any remembered paths and locks.
    expect(await retryHost.invoke(relocateProject.name, f.request)).toEqual({
      ok: true,
      value: { projectId: "p", rootPath: f.next },
    });
    await expectPlacement(f.open(), f.next);
    expect(f.publish).toHaveBeenCalledExactlyOnceWith(["w"]);
    await expect(readFile(journal)).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test("refuses racing moves and rechecks the root after chat preparation", async () => {
  const f = await fixture();
  await rename(f.old, f.next);
  f.prepare.mockImplementationOnce(async (ids, run) => {
    expect([...ids]).toEqual(["w"]);
    expect(await f.relocate()).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("Another project") },
    });
    await mkdir(f.old);
    await run();
  });
  expect(await f.relocate()).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("available again") },
  });
  expect(await f.projects.get("p")).toEqual(f.project);
  expect(f.publish).not.toHaveBeenCalled();
});

test("keeps the original records when a chat is busy and guards only owned chat writes", async () => {
  const f = await fixture();
  await rename(f.old, f.next);
  f.prepare.mockRejectedValueOnce(new Error("Stop running chats"));
  expect(await f.relocate()).toMatchObject({ ok: false, error: { message: "Stop running chats" } });
  await f.agents.withRootRelocation(new Set(["w"]), async () => {
    await expect(f.agents.upsert(f.chat)).rejects.toThrow("reconnecting");
    expect(() => f.agents.beginDelete("chat")).toThrow("reconnecting");
    await f.agents.upsert({ ...f.chat, id: "other", workspaceId: "unrelated" });
  });
  expect(await f.agents.get("chat")).toEqual(f.chat);
  expect(await f.projects.get("p")).toEqual(f.project);
  expect(f.publish).not.toHaveBeenCalled();
});

test("leaves a journal with conflicting records intact and never overwrites unrelated data", async () => {
  const f = await fixture();
  await mkdir(join(f.home, "projects"));
  const journal = join(f.home, "projects", "root-relocation.json");
  const bytes = JSON.stringify({
    version: 1,
    projectId: "p",
    root: f.old,
    destination: f.next,
    workspaces: [{ workspaceId: "w", cwd: f.home, mainRepoRoot: null, worktreeRoot: null }],
    chats: [],
  });
  await writeFile(journal, bytes);
  await expect(f.host.recover()).rejects.toThrow("records changed");
  expect(await readFile(journal, "utf8")).toBe(bytes);
  expect(await f.workspaces.get("w")).toEqual(f.workspace);
});

test("reserves the destination against concurrent Add project and rejects stale whole-record writes", async () => {
  const f = await fixture();
  await rename(f.old, f.next);
  const original = f.workspaces.withRootRelocation.bind(f.workspaces);
  let allocation: Promise<typeof f.project> | undefined;
  vi.spyOn(f.workspaces, "withRootRelocation").mockImplementationOnce((run) =>
    original(async (batch) => {
      allocation = f.projects.getOrCreateActiveByRoot({
        rootPath: f.next,
        kind: "non_git",
        displayName: "Other",
        timestamp: stamp,
      });
      await run(batch);
    }),
  );
  const invoke = (method: string, input: unknown) =>
    invokeOttoBuiltin(
      { "otto-workspace-git": f.host.invoke },
      "otto-workspace-git",
      method,
      input,
      "client",
    );
  expect(invoke("unrelated.request", {})).toBeUndefined();
  expect(
    relocateProject.output.parse(
      await invoke(relocateProject.name, {
        hostId: "host",
        projectId: "p",
        expectedRootPath: f.old,
        rootPath: f.next,
      }),
    ),
  ).toMatchObject({ ok: true });
  expect(await allocation).toMatchObject({ projectId: "p", rootPath: f.next });
  expect(await f.projects.list()).toHaveLength(1);
  await expect(f.projects.upsert(f.project)).rejects.toThrow("project moved");
  await expect(f.workspaces.upsert(f.workspace)).rejects.toThrow("project moved");
  await expect(f.agents.upsert(f.chat)).rejects.toThrow("project moved");
  expect(
    await f.projects.update("p", (current) => ({ ...current, customName: "Updated" })),
  ).toMatchObject({ rootPath: f.next, customName: "Updated" });
});

test("only closes idle members and rejects startup, running, pending, changing or mismatched chats before closing any", () => {
  const ids = new Set(["w"]);
  const saved = [{ id: "closed", workspaceId: "w" }];
  const idle = {
    id: "idle",
    workspaceId: "w",
    lifecycle: "idle",
    pendingPermissions: new Map(),
    pendingTurnClaim: null,
  };
  const external = { ...idle, id: "other", workspaceId: "other", lifecycle: "running" };
  const never = () => false;
  const list = prepareChatSet(ids, saved, [idle, external], never, never);
  expect(list.idle).toEqual(["idle"]);
  expect([...list.chats]).toEqual(["closed", "idle"]);
  for (const changed of [
    { lifecycle: "initializing" },
    { lifecycle: "running" },
    { pendingTurnClaim: "replacement" as const },
    { pendingTurnClaim: "queued_follow_up" as const },
    { pendingPermissions: new Map([["request", 1]]) },
    { id: "closed", workspaceId: "other" },
  ]) {
    expect(() =>
      prepareChatSet(ids, saved, [idle, { ...idle, id: "second", ...changed }], never, never),
    ).toThrow("Stop running");
  }
  expect(() => prepareChatSet(ids, saved, [idle], () => true, never)).toThrow("Stop running");
  expect(() => prepareChatSet(ids, saved, [idle], never, () => true)).toThrow(
    "Wait for chat changes",
  );
});

test("a transient missing folder seen only by a directory reader still emits a sequenced return", async () => {
  const f = await fixture();
  const service = new DirectorySyncService();
  const update = vi.fn();
  const observer = observeProjectRoots(f.projects, update);
  const record = (await f.projects.get("p"))!;
  const descriptor = async () =>
    WorkspaceProjectDescriptorPayloadSchema.parse({
      projectId: "p",
      projectDisplayName: "Fixture",
      projectKind: "non_git",
      projectRootPath: f.old,
      projectOffline: await describeProjectOffline(record),
    });
  await observer.scan();
  await rename(f.old, f.next);
  const first = service.synchronizeProjects([await descriptor()], {});
  expect(first.projects[0]?.projectOffline).toBe(true);
  await rename(f.next, f.old);
  await observer.scan();
  expect(update).toHaveBeenCalledExactlyOnceWith(record);
  const returned = service.sequenceProjectUpdate(
    { kind: "upsert", project: await descriptor() },
    true,
  );
  expect(returned).toMatchObject({
    kind: "upsert",
    project: { projectId: "p", projectRootPath: f.old },
  });
  expect(returned.kind === "upsert" && returned.project.projectOffline).toBeUndefined();
  await observer.scan();
  expect(update).toHaveBeenCalledTimes(1);
});

test("legacy explicit Offline protects missing children even when the base reappears", async () => {
  const f = await fixture();
  await f.projects.upsert({ ...f.project, offline: true });
  await rename(f.workspace.cwd, f.next);
  const service = new WorkspaceReconciliationService({
    projectRegistry: f.projects,
    workspaceRegistry: f.workspaces,
    logger: createTestLogger(),
  });
  expect((await service.runOnce()).changesApplied).toEqual([]);
  expect(await f.workspaces.get("w")).toEqual(f.workspace);
  expect(await f.relocate({ rootPath: f.old })).toMatchObject({ ok: false });
});

test("publishes committed paths through the registry and agent manager even when a client drops", async () => {
  const f = await fixture();
  const manager = new AgentManager({ registry: f.agents, clients: {}, logger: createTestLogger() });
  const snapshots: string[] = [];
  const unsubscribe = manager.subscribe((event) => {
    if (event.type === "agent_state") snapshots.push(event.agent.cwd);
  });
  const roots: string[] = [];
  const stop = f.projects.subscribeToMutations((update) => {
    if (update.kind === "upsert" && update.project) roots.push(update.project.rootPath);
  });
  f.prepare.mockImplementationOnce((ids, run) => manager.withProjectRelocation(ids, run));
  f.publish.mockRejectedValueOnce(new Error("client disappeared"));
  try {
    await rename(f.old, f.next);
    expect(await f.relocate()).toMatchObject({ ok: true });
    expect(roots).toEqual([f.next]);
    expect(snapshots).toEqual([join(f.next, "child")]);
    expect(f.publish).toHaveBeenCalledExactlyOnceWith(["w"]);
    expect(manager.getAgent("chat")).toBeNull();
  } finally {
    unsubscribe();
    stop();
  }
});

test("rejects project aliases and a child symlink escaping the destination before any chat changes", async () => {
  const f = await fixture();
  await rename(f.old, f.next);
  const alias = join(f.home, "alias");
  await symlink(f.next, alias, "junction");
  await f.projects.upsert({ ...f.project, projectId: "other", rootPath: alias });
  expect(await f.relocate()).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("another project") },
  });
  const dir = join(f.home, "elsewhere");
  await mkdir(dir);
  await symlink(join(f.next, "child"), join(dir, "child"), "junction");
  expect(await f.relocate({ rootPath: dir })).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("does not contain") },
  });
  expect(f.prepare).not.toHaveBeenCalled();
  expect(await f.projects.get("p")).toEqual(f.project);
});
