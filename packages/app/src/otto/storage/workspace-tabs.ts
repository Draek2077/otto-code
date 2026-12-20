// COMPAT(otto09WorkspaceTabs): added in v0.10.0, review after 2027-06-19.
// A single retired target would otherwise invalidate every workspace in the
// strict layout envelope. Translate only known Otto shapes before validation.
// Opening a saved tab must never replay a rename, generation, or remote action.
function panel(pluginId: string, panelId: string) {
  return { kind: "plugin", pluginId, panelId, context: "workspace" } as const;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function authoringTarget(target: Record<string, unknown>) {
  if (typeof target.authoringAgentId === "string" && target.authoringAgentId.trim()) {
    return { kind: "agent", agentId: target.authoringAgentId };
  }
  if (typeof target.draftId === "string" && target.draftId.trim()) {
    return { kind: "draft", draftId: target.draftId };
  }
  return panel("otto-architectural-views", "views");
}

function historyTarget({ path, startLine, endLine }: Record<string, unknown>) {
  const range =
    positiveInteger(startLine) && positiveInteger(endLine) && endLine >= startLine
      ? { startLine, endLine }
      : undefined;
  return { kind: "file_history", path, ...(range ? { range } : {}) };
}

function sourceTarget(target: Record<string, unknown>) {
  return {
    kind: "file",
    path: target.path,
    ...(positiveInteger(target.line) ? { lineStart: target.line } : {}),
    ...(positiveInteger(target.column) ? { columnStart: target.column } : {}),
  };
}

export function migrateOttoWorkspaceTabTarget(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("kind" in value)) return value;
  const target = value as Record<string, unknown>;
  switch (target.kind) {
    case "projectKnowledge":
      return panel("otto-project-knowledge", "knowledge");
    case "contextManagement":
      return panel("otto-project-knowledge", "context-management");
    case "artifact":
      return panel("otto-artifacts", "artifacts");
    case "visualizer":
      return panel("otto-visualizer", "visualizer");
    case "workflowRun":
    case "orchestrationGraph":
      return panel("otto-workflows", "workflows");
    case "architecturalViewDraft":
      return authoringTarget(target);
    case "architecturalView":
      return panel("otto-architectural-views", "views");
    case "fileHistory":
      return historyTarget(target);
    case "codeReferences":
    case "codeRename":
      return sourceTarget(target);
    case "project_search":
    case "refine":
      return { kind: "files" };
    case "gitLog":
      return { kind: "changes_tree" };
    case "communicationsRoom":
      // No conversation renderer is available. Let ordinary New tab restoration
      // handle this slot. The original destination stays in the recovery copy.
      return { kind: "new_tab" };
    default:
      return value;
  }
}
