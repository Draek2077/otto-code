import { join } from "node:path";
import { relocateProject } from "@getpaseo/plugin/otto/workspace-git";
import type { AgentStorage } from "../../agent/agent-storage.js";
import type {
  FileBackedProjectRegistry,
  FileBackedWorkspaceRegistry,
} from "../../workspace-registry.js";
import { readJournal, restore, transact, type Stores } from "./journal.js";
import { planRelocation, type Request } from "./plan.js";

interface Dependencies {
  home: string;
  hostId: string;
  projects: FileBackedProjectRegistry;
  workspaces: FileBackedWorkspaceRegistry;
  agents: AgentStorage;
  prepare(ids: ReadonlySet<string>, run: () => Promise<void>): Promise<void>;
  publish(ids: string[]): Promise<void>;
  onPublicationError?(error: unknown): void;
}

export function createProjectRecovery(deps: Dependencies) {
  const path = join(deps.home, "projects", "root-relocation.json");
  let busy = false;
  async function exclusive(ids: ReadonlySet<string>, run: (stores: Stores) => Promise<void>) {
    await deps.projects.withRootRelocation((projects) =>
      deps.workspaces.withRootRelocation((workspaces) =>
        deps.agents.withRootRelocation(ids, (agents) => run({ projects, workspaces, agents })),
      ),
    );
  }
  async function recover() {
    const journal = await readJournal(path);
    if (!journal) return;
    const ids = new Set(journal.workspaces.map((w) => w.workspaceId));
    await exclusive(ids, (stores) => restore(path, journal, stores));
  }
  async function relocate(input: Request) {
    if (input.hostId !== deps.hostId) throw new Error("This request belongs to another host.");
    if (busy) throw new Error("Another project is reconnecting. Wait for it to finish.");
    busy = true;
    try {
      if (await readJournal(path))
        throw new Error("Restart the host to finish the previous project recovery.");
      const first = await planRelocation(
        input,
        await deps.projects.list(),
        await deps.workspaces.listAll(),
      );
      const ids = new Set(first.workspaces.map((w) => w.workspaceId));
      await deps.prepare(ids, () =>
        exclusive(ids, async (stores) => {
          // Revalidate after closing idle sessions and acquiring the normal storage writers.
          const plan = await planRelocation(
            input,
            stores.projects.records,
            stores.workspaces.records,
          );
          if (
            plan.workspaces.length !== ids.size ||
            plan.workspaces.some((w) => !ids.has(w.workspaceId))
          ) {
            throw new Error("The project's workspaces changed. Reopen the project.");
          }
          await transact(path, plan, stores);
        }),
      );
      // The write is definitive. A disconnected subscriber cannot undo the commit.
      for (const operation of [
        () => deps.projects.publishRelocation(input.projectId),
        () => deps.publish([...ids]),
      ]) {
        try {
          await operation();
        } catch (error) {
          deps.onPublicationError?.(error);
        }
      }
      return { projectId: input.projectId, rootPath: first.root };
    } finally {
      busy = false;
    }
  }
  async function respond(value: unknown) {
    try {
      return { ok: true as const, value: await relocate(relocateProject.input.parse(value)) };
    } catch (error) {
      return {
        ok: false as const,
        error: {
          kind: "failed" as const,
          message: (error instanceof Error
            ? error.message
            : "Could not reconnect this project."
          ).slice(0, 1000),
        },
      };
    }
  }
  return {
    recover,
    invoke(method: string, value: unknown) {
      return method === relocateProject.name ? respond(value) : undefined;
    },
  };
}
