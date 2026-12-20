// A standalone workspace can browse a chosen project, but cannot be used
// as that project's execution target. Only the host directory proves ownership.
export function workflowDirectorySelection(
  panel: boolean,
  workspace: { id: string; projectId: string | null } | undefined,
  selectedProject: string,
) {
  const owner = workspace?.projectId;
  const fromDirectory = panel && Boolean(owner);
  const projectId = fromDirectory ? owner! : selectedProject || owner || "";
  return {
    projectId,
    workspaceId: workspace && owner && owner === projectId ? workspace.id : "",
    showProjectPicker: !fromDirectory,
  };
}
