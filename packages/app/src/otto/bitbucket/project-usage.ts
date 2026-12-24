import { forgeFromRemoteUrl } from "@/git/forge";
import type { WorkspaceDescriptor } from "@/stores/session-store";

type ProjectCheckout = Pick<WorkspaceDescriptor, "projectId" | "gitRuntime" | "forge">;

/** Prefer the host's current forge (including SSH aliases) over the project's cached identity. */
export function projectUsesBitbucket(
  projectId: string,
  projectKey: string | null | undefined,
  workspaces: Iterable<ProjectCheckout>,
): boolean {
  let hasRemoteInfo = false;
  for (const workspace of workspaces) {
    if (workspace.projectId !== projectId) continue;
    const url = workspace.gitRuntime?.remoteUrl;
    if (!workspace.forge && url === undefined) continue;
    hasRemoteInfo = true;
    if ((workspace.forge ?? forgeFromRemoteUrl(url)) === "bitbucket-cloud") return true;
  }
  // An idle project may have no hydrated workspace. The host normalizes its key to
  // remote:host[:port]/owner/repo, optionally followed by a subdirectory fragment.
  if (hasRemoteInfo || !projectKey?.startsWith("remote:")) return false;
  return forgeFromRemoteUrl("https://" + projectKey.slice("remote:".length)) === "bitbucket-cloud";
}
