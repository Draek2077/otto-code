import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";

interface Selection {
  serverId: string;
  workspaceId: string;
}
interface Context {
  active: Selection | null;
  last: Selection | null;
  lookupWorkspace(
    serverId: string,
    workspaceId: string,
  ): { id: string; projectId: string | null } | null;
}

const projectScreens = new Set([
  "otto-architectural-views/views",
  "otto-artifacts/artifacts",
  "otto-kanban/board",
  "otto-project-knowledge/knowledge",
  "otto-workflows/workflows",
]);

export function screenProjectId({ host, params }: Pick<PluginScreenProps, "host" | "params">) {
  return params.projectHostId === host.id ? (params.projectId ?? "") : "";
}

/** Capture the workspace on navigation. A later picker change belongs to that screen. */
export function ottoScreenContext(
  plugin: { id: string; serverId: string },
  input: PluginOpenScreenInput,
  context: Context,
): PluginOpenScreenInput {
  const screen = `${plugin.id}/${input.screenId}`;
  const useWorkspace = screen === "otto-project-knowledge/context-management";
  if (!useWorkspace && !projectScreens.has(screen)) return input;
  const params = input.params ?? {};
  // Keep direct links (including artifact references) and explicit choices intact.
  if (Object.keys(params).some((key) => key !== "workspaceId")) return input;
  const candidates = params.workspaceId
    ? [{ serverId: plugin.serverId, workspaceId: params.workspaceId }]
    : [context.active, context.last];
  for (const selection of candidates) {
    if (!selection || selection.serverId !== plugin.serverId) continue;
    const workspace = context.lookupWorkspace(selection.serverId, selection.workspaceId);
    // A removed or standalone workspace must not borrow a previous project's data.
    if (!workspace) return input;
    const projectHostId = plugin.serverId;
    if (useWorkspace) {
      return { ...input, params: { projectHostId, workspaceId: workspace.id } };
    }
    if (!workspace.projectId) return input;
    return { ...input, params: { ...params, projectHostId, projectId: workspace.projectId } };
  }
  return input;
}
