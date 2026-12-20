import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { afterEach, expect, it } from "vitest";
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import pino from "pino";
import {
  FileBackedProjectRegistry,
  createPersistedProjectRecord,
  FileBackedWorkspaceRegistry,
  createPersistedWorkspaceRecord,
} from "../workspace-registry.js";
import { loadPersistedConfig } from "../persisted-config.js";
import { AgentStorage, parseStoredAgentRecord } from "../agent/agent-storage.js";
import {
  readPaseoWorktreeMetadata,
  writePaseoWorktreeMetadata,
} from "../../utils/worktree-metadata.js";

const roots: string[] = [];
const logger = pino({ level: "silent" });
afterEach(async () => {
  for (const root of roots.splice(0)) await removeTempDir(root);
});

async function makeTempRoot(): Promise<string> {
  const directory = await createTempDir(path.join(tmpdir(), "otto-store-continuity-"), {
    cleanup: "manual",
  });
  roots.push(directory);
  return directory;
}

it("reads the metadata directory used by existing Otto worktrees", async () => {
  const directory = await makeTempRoot();
  await mkdir(path.join(directory, ".git", "otto"), { recursive: true });
  const metadata = { version: 2, baseRefName: "main", baseRef: "refs/remotes/origin/main" };
  await writeFile(path.join(directory, ".git", "otto", "worktree.json"), JSON.stringify(metadata));
  expect(await readPaseoWorktreeMetadata(directory)).toEqual(metadata);
});

it("creates Otto metadata for a fresh checkout before writing it", async () => {
  const directory = await makeTempRoot();
  await mkdir(path.join(directory, ".git"));
  await writePaseoWorktreeMetadata(directory, { baseRefName: "main" });
  expect(await readPaseoWorktreeMetadata(directory)).toEqual({ version: 1, baseRefName: "main" });
  expect(await readdir(path.join(directory, ".git"))).toEqual(["otto"]);
});

it("retains Otto project settings on disk when Paseo renames and removes projects", async () => {
  const directory = await makeTempRoot();
  const file = path.join(directory, "projects.json");
  const record = createPersistedProjectRecord({
    projectId: "project-1",
    rootPath: directory,
    kind: "git",
    displayName: "Original",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  });
  const otto = { kanban: { boardId: "7" }, knowledgeLocation: "repo" };
  await writeFile(file, JSON.stringify([{ ...record, ...otto }]));
  const registry = new FileBackedProjectRegistry(file, logger);
  await registry.upsert({ ...record, displayName: "Renamed" });
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual([
    { ...record, displayName: "Renamed", ...otto },
  ]);
  // Otto-only values stay out of Paseo's runtime and wire projections.
  expect(await registry.get(record.projectId)).not.toHaveProperty("kanban");
  await registry.remove(record.projectId);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual([]);
});

it("retains Otto agent and nested config fields while honoring edits and removals", async () => {
  const directory = await makeTempRoot();
  const file = path.join(directory, "agent-1.json");
  const original = {
    id: "agent-1",
    provider: "claude",
    cwd: "/otto-project",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    title: "Original",
    labels: {},
    lastStatus: "closed",
    lastError: "old error",
    agentProfile: { name: "Builder" },
    config: { model: "old-model", ottoTeamId: "team-1", featureValues: { fast_mode: false } },
    features: [
      {
        type: "toggle",
        id: "fast_mode",
        label: "Fast",
        value: false,
        unavailableReason: "Fast mode is unavailable",
      },
    ],
  };
  await writeFile(file, JSON.stringify(original));
  const storage = new AgentStorage(directory, logger);
  const loaded = await storage.get(original.id);
  if (!loaded) throw new Error("Fixture agent failed to load");
  expect(loaded).not.toHaveProperty("agentProfile");
  const { lastError: _removed, ...next } = loaded;
  await storage.upsert({ ...next, title: "Renamed", config: { model: "new-model" } });
  const files = await readdir(directory, { recursive: true });
  const updatedPath = files.find((entry) => entry.endsWith("agent-1.json"));
  if (!updatedPath) throw new Error("Updated agent was not saved");
  const saved = JSON.parse(await readFile(path.join(directory, updatedPath), "utf8"));
  expect(saved).toMatchObject({
    title: "Renamed",
    agentProfile: original.agentProfile,
    config: { model: "new-model", ottoTeamId: "team-1" },
    ottoLegacyFeatures: original.features,
    controls: [{ type: "toggle", key: "fast_mode", label: "Fast" }],
  });
  expect(saved).not.toHaveProperty("lastError");
  expect(saved).not.toHaveProperty("features");
  expect(saved.config).not.toHaveProperty("featureValues");
  const reopened = await new AgentStorage(directory, logger).get(original.id);
  expect(reopened?.config?.providerOptions?.fast_mode).toBeUndefined();
});

it("retains worktree ownership and background visibility from Otto 0.9", async () => {
  const directory = await makeTempRoot();
  const file = path.join(directory, "workspaces.json");
  const record = createPersistedWorkspaceRecord({
    workspaceId: "workspace-1",
    projectId: "project-1",
    cwd: directory,
    kind: "worktree",
    displayName: "Existing worktree",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  });
  const { isPaseoOwnedWorktree: _ownership, background: _visibility, ...legacy } = record;
  await writeFile(file, JSON.stringify([{ ...legacy, isOttoOwnedWorktree: true, hidden: true }]));
  const registry = new FileBackedWorkspaceRegistry(file, logger);
  const loaded = await registry.get(record.workspaceId);
  expect(loaded).toMatchObject({ isPaseoOwnedWorktree: true, background: true });
  if (!loaded) throw new Error("Fixture workspace failed to load");
  await registry.upsert({ ...loaded, background: false });
  const reloaded = await new FileBackedWorkspaceRegistry(file, logger).get(record.workspaceId);
  expect(reloaded).toMatchObject({ isPaseoOwnedWorktree: true, background: false });
  expect(JSON.parse(await readFile(file, "utf8"))[0]).toMatchObject({
    isOttoOwnedWorktree: true,
    hidden: true,
  });
});

const oldChat = {
  id: "chat-1",
  provider: "codex",
  cwd: "/project",
  workspaceId: "w",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  persistence: { provider: "codex", sessionId: "s" },
  config: {
    model: "saved-model",
    systemPrompt: "Team instructions\n\nProfile instructions",
    teamSnapshot: { teamId: "t", name: "Team", teamPrompt: "Team instructions" },
    profileSnapshot: {
      profileId: "p",
      name: "Builder",
      provider: "codex",
      roles: [],
      systemPrompt: "Profile instructions",
      respectGlobalAppendPrompt: false,
      spinner: { glowA: "red", glowB: "blue" },
      voice: { name: "v", model: "tts", provider: "local", extra: "private" },
    },
  },
};
it("restores frozen 0.9 chat identity and instructions without putting prompts into labels", async () => {
  const dir = await makeTempRoot();
  await writeFile(path.join(dir, "chat-1.json"), JSON.stringify(oldChat));
  const open = () => new AgentStorage(dir, logger);
  const first = open();
  const chat = await first.get(oldChat.id);
  if (!chat?.config?.ottoProfile) throw new Error("Missing recovered profile");
  expect(chat.config.ottoProfile).toMatchObject({
    id: "p",
    name: "Builder",
    respectGlobal: false,
    prompt: oldChat.config.systemPrompt,
  });
  expect(chat.config.systemPrompt).toBeUndefined();
  expect(JSON.parse(chat.labels["otto.profile"])).toEqual({
    id: "p",
    name: "Builder",
    spinner: oldChat.config.profileSnapshot.spinner,
    voice: { name: "v", model: "tts", provider: "local" },
  });
  await first.upsert({ ...chat, title: "Renamed" });
  const second = open();
  const saved = await second.get(chat.id);
  expect(saved?.config).toEqual(chat.config);
  expect(saved?.persistence).toEqual(oldChat.persistence);
  await second.upsert({ ...chat, labels: {}, config: { model: "plain" } });
  const third = open();
  const unbound = await third.get(chat.id);
  expect(unbound?.config).toEqual({ model: "plain" });
  expect(unbound?.labels).toEqual({});
  await third.upsert({ ...chat, labels: {}, config: { model: "another" } });
  expect((await open().get(chat.id))?.config).toEqual({ model: "another" });
  const file = (await readdir(dir, { recursive: true })).find((p) => p.endsWith("chat-1.json"));
  if (!file) throw new Error("Missing saved chat");
  expect(JSON.parse(await readFile(path.join(dir, file), "utf8")).config).toMatchObject({
    profileSnapshot: oldChat.config.profileSnapshot,
    teamSnapshot: oldChat.config.teamSnapshot,
  });
});
it("respects custom prompts, previous personality ids, explicit removal and newer profile choices", () => {
  const { profileId, ...snapshot } = oldChat.config.profileSnapshot;
  const parse = (patch: Record<string, unknown>) =>
    parseStoredAgentRecord({ ...oldChat, config: { ...oldChat.config, ...patch } }).config;
  const custom = parse({
    systemPrompt: "My instructions",
    profileSnapshot: undefined,
    personalitySnapshot: { ...snapshot, personalityId: profileId },
  });
  expect(custom?.systemPrompt).toBe("My instructions");
  expect(custom?.ottoProfile?.id).toBe(profileId);
  expect(
    parse({ profileSnapshot: null, personalitySnapshot: { ...snapshot, personalityId: profileId } })
      ?.ottoProfile,
  ).toBeUndefined();
  expect(
    parse({ profileSnapshot: { ...snapshot, profileId, provider: "other" } })?.ottoProfile,
  ).toBeUndefined();
  expect(parse({ ottoProfile: { ...custom?.ottoProfile, id: "new" } })?.ottoProfile?.id).toBe(
    "new",
  );
});
it.each(["invalid", "duplicate"])(
  "keeps healthy project rows readable and refuses a partial rewrite with a %s neighbor",
  async (kind) => {
    const file = path.join(await makeTempRoot(), "projects.json");
    const good = createPersistedProjectRecord({
      projectId: "p",
      rootPath: "/repo",
      displayName: "repo",
      kind: "git",
      createdAt: oldChat.createdAt,
      updatedAt: oldChat.updatedAt,
    });
    const bytes = JSON.stringify([
      good,
      kind === "duplicate" ? { ...good, displayName: "collision" } : { projectId: "q" },
      { ...good, projectId: "r" },
    ]);
    await writeFile(file, bytes);
    const registry = new FileBackedProjectRegistry(file, logger);
    expect((await registry.list()).map((r) => r.projectId)).toEqual(["p", "r"]);
    await expect(registry.remove("p")).rejects.toThrow("blocked");
    expect(await readFile(file, "utf8")).toBe(bytes);
  },
);
it("loads a Windows BOM registry once for concurrent readers and retains project bindings on edits", async () => {
  const file = path.join(await makeTempRoot(), "projects.json");
  const record = createPersistedProjectRecord({
    projectId: "p",
    rootPath: "/repo",
    displayName: "repo",
    kind: "git",
    createdAt: oldChat.createdAt,
    updatedAt: oldChat.updatedAt,
  });
  const bindings = {
    knowledgeLocation: "host",
    knowledgeDirectoryName: "kept",
    workflowDirectoryName: "flows",
    artifactDirectoryName: "artifacts",
    scheduleDirectoryName: "jobs",
  };
  await writeFile(file, "\uFEFF" + JSON.stringify([{ ...record, ...bindings }]));
  const registry = new FileBackedProjectRegistry(file, logger);
  const [one, two] = await Promise.all([registry.get("p"), registry.get("p")]);
  expect(one).toBe(two);
  expect((await registry.ottoMetadata.read("p")).record).toMatchObject(bindings);
  await registry.upsert({ ...record, displayName: "Changed" });
  expect(JSON.parse(await readFile(file, "utf8"))[0]).toMatchObject({
    ...bindings,
    displayName: "Changed",
  });
});

it("keeps fresh metadata, refuses a stale registry rewrite and never drops new neighbors", async () => {
  const file = path.join(await makeTempRoot(), "projects.json");
  const p = createPersistedProjectRecord({
    projectId: "p",
    rootPath: "/repo",
    displayName: "repo",
    kind: "git",
    createdAt: oldChat.createdAt,
    updatedAt: oldChat.updatedAt,
  });
  const registry = new FileBackedProjectRegistry(file, logger);
  await registry.upsert(p);
  const meta = await registry.ottoMetadata.read("p");
  await registry.ottoMetadata.update({
    projectId: "p",
    expectedRevision: meta.revision,
    patch: { knowledgeLocation: "host", knowledgeDirectoryName: "original" },
  });
  await registry.upsert({ ...p, displayName: "Renamed" });
  const fresh = JSON.parse(await readFile(file, "utf8"));
  expect(fresh[0]).toMatchObject({ displayName: "Renamed", knowledgeDirectoryName: "original" });
  const external = JSON.stringify([...fresh, { ...p, projectId: "other" }]);
  await writeFile(file, external);
  await expect(registry.remove("p")).rejects.toThrow("changed on disk");
  expect(await readFile(file, "utf8")).toBe(external);
});

it("upgrades a linked 0.9 home, edits it and reopens without changing its recovery copy", async () => {
  const home = await makeTempRoot();
  const project = createPersistedProjectRecord({
    projectId: "project",
    kind: "git",
    rootPath: home,
    displayName: "Original",
    createdAt: oldChat.createdAt,
    updatedAt: oldChat.updatedAt,
  });
  const {
    isPaseoOwnedWorktree: _owned,
    background: _background,
    ...workspace
  } = createPersistedWorkspaceRecord({
    projectId: project.projectId,
    workspaceId: oldChat.workspaceId,
    cwd: home,
    kind: "worktree",
    displayName: "Feature",
    createdAt: oldChat.createdAt,
    updatedAt: oldChat.updatedAt,
  });
  const settings = {
    knowledgeLocation: "host",
    knowledgeDirectoryName: "retained",
    kanban: { boardId: "7" },
  };
  const original = new Map([
    [
      "config.json",
      JSON.stringify({
        version: 1,
        daemon: { listen: "127.0.0.1:6788", gitFetch: { mode: "auto" } },
      }),
    ],
    ["projects/projects.json", JSON.stringify([{ ...project, ...settings }])],
    [
      "projects/workspaces.json",
      JSON.stringify([{ ...workspace, isOttoOwnedWorktree: true, hidden: true }]),
    ],
    ["agents/chat-1.json", JSON.stringify({ ...oldChat, cwd: home })],
    [
      "schedules/scheduled.json",
      JSON.stringify({ id: "scheduled", target: { agentId: oldChat.id } }),
    ],
    ["server-id", "retained-id"],
  ]);
  const timeline = path.join(home, "agent-timelines", "chat-1.jsonl");
  const history = '{"type":"message","text":"historical work"}\n';
  await mkdir(path.dirname(timeline));
  await writeFile(timeline, history);
  for (const [file, bytes] of original) {
    const full = path.join(home, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, bytes);
  }
  const open = () => {
    expect(loadPersistedConfig(home).daemon?.listen).toBe("127.0.0.1:6788");
    return {
      projects: new FileBackedProjectRegistry(path.join(home, "projects/projects.json"), logger),
      workspaces: new FileBackedWorkspaceRegistry(
        path.join(home, "projects/workspaces.v2.json"),
        logger,
        { legacyFilePath: path.join(home, "projects/workspaces.json") },
      ),
      chats: new AgentStorage(path.join(home, "agents"), logger),
    };
  };
  const first = open();
  const chat = await first.chats.get(oldChat.id);
  if (!chat?.workspaceId) throw new Error("Missing chat workspace");
  const linked = await first.workspaces.get(chat.workspaceId);
  if (!linked?.projectId) throw new Error("Missing linked workspace");
  const owner = await first.projects.get(linked.projectId);
  if (!owner) throw new Error("Missing linked project");
  expect(linked).toMatchObject({ isPaseoOwnedWorktree: true, background: true });
  await first.projects.upsert({ ...owner, displayName: "Renamed" });
  await first.workspaces.upsert({ ...linked, background: false });
  await first.chats.upsert({ ...chat, title: "Resumed" });
  const next = open();
  expect(await next.projects.get(project.projectId)).toMatchObject({ displayName: "Renamed" });
  expect(await readFile(path.join(home, "projects/workspaces.json"), "utf8")).toEqual(
    original.get("projects/workspaces.json"),
  );
  expect(
    JSON.parse(await readFile(path.join(home, "projects/workspaces.v2.json"), "utf8")),
  ).toMatchObject([
    {
      workspaceId: workspace.workspaceId,
      isOttoOwnedWorktree: true,
      hidden: true,
      background: false,
    },
  ]);
  expect(await next.workspaces.get(workspace.workspaceId)).toMatchObject({
    projectId: project.projectId,
    isPaseoOwnedWorktree: true,
    background: false,
  });
  expect(await next.chats.get(oldChat.id)).toMatchObject({
    title: "Resumed",
    workspaceId: workspace.workspaceId,
    persistence: oldChat.persistence,
    config: { ottoProfile: { id: "p" } },
  });
  expect(
    JSON.parse(await readFile(path.join(home, "projects/projects.json"), "utf8"))[0],
  ).toMatchObject(settings);
  expect(JSON.parse(await readFile(path.join(home, "otto-config.json"), "utf8"))).toMatchObject({
    daemon: { gitFetch: { mode: "auto" } },
  });
  expect(await readFile(timeline, "utf8")).toBe(history);
  for (const [file, bytes] of original) {
    expect(await readFile(path.join(home, "otto-0.9-backup", file), "utf8")).toBe(bytes);
  }
});

it("updates only generated tool references on an exact 0.9 role prompt match", () => {
  const authored = "My example calls list_agent_profiles and create_chat";
  const directive =
    "You are a focused personality (roles: coder). Someone is waiting on this specific task - stay on it and finish it. You can still call list_agent_profiles to see the roster, but don't create child chats or start side workflows unless it is genuinely essential to completing this job.";
  const prompt = [oldChat.config.teamSnapshot.teamPrompt, authored, directive].join("\n\n");
  const parse = (systemPrompt: string) =>
    parseStoredAgentRecord({
      ...oldChat,
      config: {
        ...oldChat.config,
        systemPrompt,
        profileSnapshot: {
          ...oldChat.config.profileSnapshot,
          systemPrompt: authored,
          roles: ["worker"],
        },
      },
    }).config;
  const migrated = parse(prompt);
  expect(migrated?.ottoProfile?.prompt).toBe(
    prompt.replace("call list_agent_profiles", "call list_profiles"),
  );
  expect(migrated?.systemPrompt).toBeUndefined();
  const custom = prompt + " My own extra instruction.";
  expect(parse(custom)?.systemPrompt).toBe(custom);
});

it("points an imported orchestrator at ordinary Workflow discovery without rewriting authored examples", () => {
  const original = "Example with start_workflow and create_chat";
  const generated =
    "You are the orchestrator - the team's sole conductor. Choose tools because the task needs their specific capability, never because a tool is available or named. Do a small, self-contained task directly. Use create_chat only for an independently executable piece of active work that benefits from its own chat. Use suggest_task only to preserve a concrete, out-of-scope follow-up for later. Use start_workflow only when the active work needs a declared multi-chat Workflow with daemon-managed fan-out, gathering, judging, loops, or approval gates. For work that genuinely needs a Workflow: (1) if the shape is unclear, dispatch research and planning chats; (2) declare the Workflow with start_workflow - phases typed research/plan/implement/design/verify/gate/deliver, fanning out where several angles help and attaching a judger to grade them, looping until enough pass; (3) put a gate before irreversible or costly steps so the user approves; (4) synthesize the passing results into the deliverable. Every phase maps to a teammate's role; if the active team lacks a role a phase needs, say so plainly and stop rather than papering over the gap. (Your roles: orchestrator.)";
  const fromDisk = [oldChat.config.teamSnapshot.teamPrompt, original, generated].join("\n\n");
  const parse = (systemPrompt: string) =>
    parseStoredAgentRecord({
      ...oldChat,
      config: {
        ...oldChat.config,
        systemPrompt,
        profileSnapshot: {
          ...oldChat.config.profileSnapshot,
          systemPrompt: original,
          roles: ["orchestrator"],
        },
      },
    }).config;
  const migrated = parse(fromDisk)?.ottoProfile?.prompt;
  expect(migrated).toContain(original);
  expect(migrated).toContain("workflow_catalog");
  expect(migrated).toContain("workflow_operation");
  expect(migrated?.match(/start_workflow/g)).toHaveLength(1);
  expect(parse(fromDisk + " Extra")?.systemPrompt).toBe(fromDisk + " Extra");
});
