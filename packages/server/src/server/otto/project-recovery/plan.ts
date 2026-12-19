import { isAbsolute, relative, resolve, sep } from "node:path";
import { realpath } from "node:fs/promises";
import type { z } from "zod";
import type { relocateProject } from "@getpaseo/plugin/otto/workspace-git";
import { createRealpathAwarePathMatcher } from "../../../utils/path.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "../../workspace-registry.js";
import { isDirectory, isProjectOffline } from "./availability.js";

export type Request = z.infer<typeof relocateProject.input>;

// Stored paths are lexical. Resolve aliases only for collision and containment
// checks, never to choose which external checkout or chat changes ownership.
function beneath(root: string, target: string) {
  const suffix = relative(root, target);
  return !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(".." + sep);
}
export function remap(path: string, from: string, to: string): string {
  return isAbsolute(path) && beneath(from, path) ? resolve(to, relative(from, path)) : path;
}
export async function planRelocation(
  request: Request,
  projects: readonly PersistedProjectRecord[],
  records: readonly PersistedWorkspaceRecord[],
) {
  const project = projects.find((p) => p.projectId === request.projectId && !p.archivedAt);
  if (!project || project.rootPath !== request.expectedRootPath || !isAbsolute(project.rootPath)) {
    throw new Error("The original project or its base folder changed. Reopen the project.");
  }
  if (!(await isProjectOffline(project)))
    throw new Error("The original folder is available again. No change was made.");
  if (!isAbsolute(request.rootPath))
    throw new Error("Select an absolute folder path on this host.");
  const root = resolve(request.rootPath);
  if (!(await isDirectory(root))) throw new Error("The selected base folder is unavailable.");
  const matches = createRealpathAwarePathMatcher(root);
  if (
    projects.some((p) => p.projectId !== project.projectId && !p.archivedAt && matches(p.rootPath))
  ) {
    throw new Error("That folder already belongs to another project.");
  }
  if (records.some((w) => w.projectId !== project.projectId && !w.archivedAt && matches(w.cwd))) {
    throw new Error("Another project already has a workspace at the selected folder.");
  }
  const realRoot = await realpath(root);
  const move = (path: string) => remap(path, project.rootPath, root);
  const workspaces = records.filter((w) => w.projectId === project.projectId);
  for (const workspace of workspaces) {
    if (workspace.archivedAt || !beneath(project.rootPath, workspace.cwd)) continue;
    const cwd = move(workspace.cwd);
    if (!(await isDirectory(cwd)) || !beneath(realRoot, await realpath(cwd))) {
      throw new Error(
        "The selected folder does not contain workspace " +
          (relative(project.rootPath, workspace.cwd) || ".") +
          ".",
      );
    }
    const occupied = createRealpathAwarePathMatcher(cwd);
    if (
      records.some((w) => w.projectId !== project.projectId && !w.archivedAt && occupied(w.cwd))
    ) {
      throw new Error("Another project already has a workspace at " + cwd + ".");
    }
  }
  return { project, root, workspaces, move };
}
