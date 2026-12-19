import { stat } from "node:fs/promises";
import type { PersistedProjectRecord, ProjectRegistry } from "../../workspace-registry.js";

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

// Only a legacy explicit Offline state is sticky. An absent drive or share
// must recover in place without a write, a path change or a new project ID.
export async function isProjectOffline(project: PersistedProjectRecord): Promise<boolean> {
  return project.offline === true || !(await isDirectory(project.rootPath));
}

// A list request can see an outage and its return between two host scans.
// Remember that observation so a client cannot get stuck on a stale flag.
const servedOffline = new WeakSet<PersistedProjectRecord>();
export async function describeProjectOffline(project: PersistedProjectRecord) {
  if (!(await isProjectOffline(project))) return undefined;
  servedOffline.add(project);
  return true;
}

// An unavailable directory cannot watch its own return. Probe once per host,
// independently of the number of clients and workspaces. Never run Git here.
export function observeProjectRoots(
  projects: Pick<ProjectRegistry, "list" | "get">,
  changed: (project: PersistedProjectRecord) => void,
) {
  let last = new Map<string, boolean>();
  let pending = false;
  let stopped = false;
  async function scan() {
    if (pending || stopped) return;
    pending = true;
    try {
      const next = new Map<string, boolean>();
      const active = (await projects.list()).filter((p) => !p.archivedAt);
      for (let start = 0; start < active.length; start += 8) {
        if (stopped) return;
        await Promise.all(
          active.slice(start, start + 8).map(async (project) => {
            const offline = await isProjectOffline(project);
            const current = await projects.get(project.projectId);
            if (stopped || !current || current.archivedAt || current.rootPath !== project.rootPath)
              return;
            next.set(current.projectId, offline);
            const transient = servedOffline.delete(current);
            if ((last.get(current.projectId) ?? false) !== offline || (transient && !offline))
              changed(current);
          }),
        );
      }
      last = next;
    } finally {
      pending = false;
    }
  }
  return {
    scan,
    start(onError: (error: unknown) => void) {
      const check = () => {
        void scan().catch(onError);
      };
      check();
      const timer = setInterval(check, 10_000);
      timer.unref();
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    },
  };
}
