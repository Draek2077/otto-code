import type { Agent, WorkspaceDescriptor } from "@/stores/session-store";
import { isWorkspaceRootAgent } from "@/subagents/policies";
import { deriveSidebarStateBucket, type SidebarStateBucket } from "@/utils/sidebar-agent-state";

export interface WorkspaceAgentActivity {
  agentId: string;
  status: WorkspaceDescriptor["status"];
  enteredAt: Date | null;
  hasActiveChat?: boolean;
}
const PRIORITY: readonly SidebarStateBucket[] = [
  "needs_input",
  "failed",
  "attention",
  "running",
  "waiting",
  "done",
];
export function workspaceStatusPriority(status: SidebarStateBucket): number {
  return PRIORITY.indexOf(status);
}
function activityStatus(agent: Agent): SidebarStateBucket {
  let status = agent.status;
  if (agent.turn.phase !== "idle") status = "running";
  else if (status === "running") status = "idle";
  return deriveSidebarStateBucket({
    status,
    waitingOn: agent.waitingOn,
    backgroundWork: agent.backgroundWork,
    pendingPermissionCount: agent.pendingPermissions.length,
    requiresAttention: agent.requiresAttention,
    attentionReason: agent.attentionReason,
  });
}
function replaces(
  current: WorkspaceAgentActivity | undefined,
  status: SidebarStateBucket,
  enteredAt: Date,
): boolean {
  if (!current) return true;
  const rank = workspaceStatusPriority(status) - workspaceStatusPriority(current.status);
  return rank < 0 || (rank === 0 && (current.enteredAt === null || enteredAt > current.enteredAt));
}
function reuse(
  old: WorkspaceAgentActivity | undefined,
  value: WorkspaceAgentActivity,
): WorkspaceAgentActivity {
  if (
    old?.agentId === value.agentId &&
    old.status === value.status &&
    Boolean(old.hasActiveChat) === Boolean(value.hasActiveChat)
  )
    return old;
  return value;
}

function isActiveChat(status: WorkspaceAgentActivity["status"]) {
  return status === "running" || status === "waiting";
}

function isVisibleChat(agent: Agent, agents: ReadonlyMap<string, Agent>) {
  // Background classifiers have no chat. A chat's own background work
  // still participates through its waiting status.
  if (agent.archivedAt || agent.background) return false;
  const parent = agent.parentAgentId ? agents.get(agent.parentAgentId) : undefined;
  return isWorkspaceRootAgent(agent, parent);
}

/** Presentation aggregation over Paseo's canonical agents, without changing their lifecycle or read state. */
export function buildWorkspaceAgentActivityIndex(
  agents: ReadonlyMap<string, Agent>,
  previous?: ReadonlyMap<string, WorkspaceAgentActivity>,
): Map<string, WorkspaceAgentActivity> {
  const next = new Map<string, WorkspaceAgentActivity>();
  const running = new Set<string>();
  for (const agent of agents.values()) {
    if (!agent.workspaceId || !isVisibleChat(agent, agents)) continue;
    const status = activityStatus(agent);
    if (isActiveChat(status)) running.add(agent.workspaceId);
    const enteredAt = agent.attentionTimestamp ?? agent.updatedAt;
    if (!replaces(next.get(agent.workspaceId), status, enteredAt)) continue;
    next.set(agent.workspaceId, { agentId: agent.id, status, enteredAt });
  }
  for (const [id, activity] of next) {
    // Omit false so pre-existing presentation snapshots stay structurally stable.
    const hasActiveChat = running.has(id);
    const value = hasActiveChat ? { ...activity, hasActiveChat: true } : activity;
    const old = previous?.get(id);
    if (old?.status === activity.status && !agents.get(activity.agentId)?.attentionTimestamp) {
      value.enteredAt = old.enteredAt;
    }
    next.set(id, reuse(old, value));
  }
  if (previous?.size === next.size && [...next].every(([id, value]) => previous.get(id) === value))
    return previous instanceof Map ? previous : new Map(previous);
  return next;
}
