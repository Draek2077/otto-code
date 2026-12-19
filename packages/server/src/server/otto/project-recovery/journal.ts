import { readFile, unlink } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import type { StoredAgentRecord } from "../../agent/agent-storage.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "../../workspace-registry.js";
import { writeJsonFileAtomic } from "../../atomic-file.js";
import type { RecoveryRecords } from "./records.js";
import { remap, type planRelocation } from "./plan.js";

type Plan = Awaited<ReturnType<typeof planRelocation>>;
export interface Stores {
  projects: RecoveryRecords<PersistedProjectRecord>;
  workspaces: RecoveryRecords<PersistedWorkspaceRecord>;
  agents: RecoveryRecords<StoredAgentRecord>;
}

// No provider credentials, transcripts, settings or client-supplied filenames.
// Only these fields are changed. Interrupted writes restore them by stable ID.
const absolute = z.string().refine(isAbsolute);
const schema = z.object({
  version: z.literal(1),
  projectId: z.string(),
  root: absolute,
  destination: absolute,
  offline: z.boolean().optional(),
  workspaces: z.array(
    z.object({
      workspaceId: z.string(),
      cwd: absolute,
      worktreeRoot: absolute.nullable(),
      mainRepoRoot: absolute.nullable(),
    }),
  ),
  chats: z.array(
    z.object({
      id: z.string(),
      workspaceId: z.string(),
      cwd: absolute,
      metadataCwd: absolute.optional(),
    }),
  ),
});
type Journal = z.infer<typeof schema>;
export async function readJournal(path: string): Promise<Journal | null> {
  try {
    return schema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function chatPaths(
  record: StoredAgentRecord,
  cwd: string,
  metadataCwd?: string,
): StoredAgentRecord {
  if (record.persistence && metadataCwd !== undefined) {
    return {
      ...record,
      cwd,
      persistence: {
        ...record.persistence,
        metadata: { ...record.persistence.metadata, cwd: metadataCwd },
      },
    };
  }
  return { ...record, cwd };
}

function prepareJournal(plan: Plan, stores: Stores): Journal {
  const { project, root, workspaces, move } = plan;
  return schema.parse({
    version: 1,
    projectId: project.projectId,
    root: project.rootPath,
    destination: root,
    offline: project.offline,
    workspaces: workspaces.map(({ workspaceId, cwd, worktreeRoot, mainRepoRoot }) => ({
      workspaceId,
      cwd,
      worktreeRoot,
      mainRepoRoot,
    })),
    chats: stores.agents.records
      .filter((a) => move(a.cwd) !== a.cwd)
      .map((a) => ({
        id: a.id,
        workspaceId: a.workspaceId,
        cwd: a.cwd,
        metadataCwd: a.persistence?.metadata?.cwd === a.cwd ? a.cwd : undefined,
      })),
  });
}

function changes(stores: Stores, journal: Journal, undo: boolean) {
  const project = stores.projects.records.find((p) => p.projectId === journal.projectId);
  const stale = () =>
    new Error("Project recovery records changed. The recovery journal has been retained.");
  if (
    !project ||
    project.archivedAt ||
    (project.rootPath !== journal.root && project.rootPath !== journal.destination)
  )
    throw stale();
  const choose = (current: string | null, before: string | null) => {
    const after = before === null ? null : remap(before, journal.root, journal.destination);
    if (current !== before && current !== after) throw stale();
    return undo ? before : after;
  };
  const workspaces = new Map(stores.workspaces.records.map((w) => [w.workspaceId, w]));
  const agents = new Map(stores.agents.records.map((a) => [a.id, a]));
  return {
    projects: [
      {
        ...project,
        rootPath: undo ? journal.root : journal.destination,
        offline: undo ? journal.offline : false,
      },
    ],
    workspaces: journal.workspaces.map((old) => {
      const w = workspaces.get(old.workspaceId);
      if (!w || w.projectId !== project.projectId) throw stale();
      return {
        ...w,
        cwd: choose(w.cwd, old.cwd)!,
        worktreeRoot: choose(w.worktreeRoot, old.worktreeRoot),
        mainRepoRoot: choose(w.mainRepoRoot, old.mainRepoRoot),
      };
    }),
    agents: journal.chats.map((old) => {
      const a = agents.get(old.id);
      if (!a || a.workspaceId !== old.workspaceId) throw stale();
      const metadataCwd =
        old.metadataCwd === undefined
          ? undefined
          : choose(a.persistence?.metadata?.cwd, old.metadataCwd)!;
      return chatPaths(a, choose(a.cwd, old.cwd)!, metadataCwd);
    }),
  };
}
type Changes = ReturnType<typeof changes>;
async function write(stores: Stores, updates: Changes) {
  await stores.workspaces.write(updates.workspaces);
  await stores.agents.write(updates.agents);
  await stores.projects.write(updates.projects);
}
function commit(stores: Stores, updates: Changes) {
  stores.workspaces.commit(updates.workspaces);
  stores.agents.commit(updates.agents);
  stores.projects.commit(updates.projects);
}

export async function restore(path: string, journal: Journal, stores: Stores) {
  const original = changes(stores, journal, true);
  await write(stores, original);
  await unlink(path);
  commit(stores, original);
}

export async function transact(path: string, plan: Plan, stores: Stores) {
  const journal = prepareJournal(plan, stores);
  const next = changes(stores, journal, false);
  await writeJsonFileAtomic(path, journal);
  try {
    await write(stores, next);
    await unlink(path);
  } catch (error) {
    try {
      await restore(path, journal, stores);
    } catch (rollbackError) {
      stores.projects.freeze();
      stores.workspaces.freeze();
      stores.agents.freeze();
      throw new Error(
        "Project recovery was interrupted. Restart the host to recover before making more changes.",
        { cause: rollbackError },
      );
    }
    throw error;
  }
  commit(stores, next);
}
