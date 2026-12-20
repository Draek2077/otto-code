interface OwnedChat {
  id: string;
  workspaceId?: string | null;
}
interface LiveChat extends OwnedChat {
  lifecycle: string;
  pendingPermissions: { size: number };
  pendingTurnClaim: "replacement" | "queued_follow_up" | null;
}

// Check the entire set before closing even the first idle session. A chat
// can have a workspace binding without a saved record during initialization.
export function prepareChatSet(
  workspaces: ReadonlySet<string>,
  records: readonly OwnedChat[],
  agents: Iterable<LiveChat>,
  busy: (id: string) => boolean,
  changing: (id: string) => boolean,
) {
  const owns = (a: OwnedChat) => Boolean(a.workspaceId && workspaces.has(a.workspaceId));
  const chats = new Set(records.filter(owns).map((a) => a.id));
  const idle: string[] = [];
  for (const agent of agents) {
    if (!owns(agent) && !chats.has(agent.id)) continue;
    if (
      !owns(agent) ||
      agent.lifecycle === "initializing" ||
      agent.lifecycle === "running" ||
      agent.pendingTurnClaim ||
      agent.pendingPermissions.size ||
      busy(agent.id)
    )
      throw new Error("Stop running chats before reconnecting this project.");
    chats.add(agent.id);
    idle.push(agent.id);
  }
  if ([...chats].some(changing))
    throw new Error("Wait for chat changes to finish before reconnecting.");
  return { chats, idle };
}
