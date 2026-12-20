import { z } from "zod";
import type { ProviderSnapshotManager } from "../../agent/provider-snapshot-manager.js";
import type { ProfileRole } from "@getpaseo/protocol/otto/agent-teams";
import { resolveHostProfile } from "./selection.js";
import { availableModel } from "./role-selection.js";
import { AgentProfileSchema, type AgentProfile } from "@getpaseo/protocol/agent-profile";
import {
  activeTeam,
  hasProfileRole,
  profileRoles,
  teamProfiles,
  type AgentTeams,
} from "@getpaseo/protocol/otto/agent-teams";
import type { AgentManager, ManagedAgent } from "../../agent/agent-manager.js";
import { AgentStatusEnum } from "../../agent/mcp-shared.js";
import { PaseoToolInputError, type PaseoToolDefinition } from "../../agent/tools/types.js";
import type { RetainedToolPolicy } from "../retained-tool-policy.js";

export function listTeamProfiles(
  roster: { agentProfiles?: readonly AgentProfile[]; agentTeams?: AgentTeams } | undefined,
  filters: string[] = [],
) {
  const requested = new Set(filters.map((role) => role.trim().toLowerCase()).filter(Boolean));
  // COMPAT(otto09Worker): added in v0.10.0, review after 2027-06-19.
  if (requested.has("worker")) requested.add("coder");
  return teamProfiles(activeTeam(roster?.agentTeams), roster?.agentProfiles ?? []).flatMap(
    (profile) => {
      const roles = profileRoles.filter((role) => hasProfileRole(profile, role));
      if (requested.size && !roles.some((role) => requested.has(role))) return [];
      // Never return personality prompts, voice cues or extension data to the model.
      return [{ ...AgentProfileSchema.strip().parse(profile), roles }];
    },
  );
}

const roleGuidance: Record<ProfileRole, string> = {
  chatter: "Handle interactive work.",
  artificer: "Create and manage artifacts.",
  scheduler: "Manage recurring tasks.",
  researcher: "Investigate and report findings.",
  planner: "Plan the implementation.",
  judger: "Verify the result against the requirements.",
  advisor: "Give an independent assessment.",
  coder: "Implement and test changes.",
  designer: "Design the user experience.",
  writer: "Write or edit content.",
  orchestrator: "Coordinate multi-chat work.",
};

function roleSummary(roles: ProfileRole[]) {
  if (!roles.length) return {};
  // A role describes delegation intent. It never grants tool permissions.
  const canLaunch = roles.some((role) =>
    ["chatter", "artificer", "scheduler", "orchestrator"].includes(role),
  );
  return {
    tier: canLaunch ? "coordinator" : "focused",
    canLaunch,
    guidance: roles.map((role) => roleGuidance[role]).join(" "),
  };
}

export async function discoverTeamProfiles(
  roster: Parameters<typeof resolveHostProfile>[0] | undefined,
  roles: string[] | undefined,
  cwd: string | undefined,
  catalog: Pick<ProviderSnapshotManager, "listProviders">,
) {
  const visible = listTeamProfiles(roster, roles).map((profile) =>
    Object.assign(profile, roleSummary(profile.roles)),
  );
  if (!roster || !cwd || !visible.length) return visible;
  // Ask only for the filtered roster and share one workspace snapshot across
  // members. A provider failure must not hide the rest of the roster.
  const providers = [...new Set(visible.map((profile) => profile.provider))];
  const entries = await catalog.listProviders({ cwd, providers, wait: true }).catch(() => []);
  const byProvider = new Map(entries.map((entry) => [entry.provider, entry]));
  return Promise.all(
    visible.map(async (profile) => {
      const entry = byProvider.get(profile.provider);
      const model = entry && availableModel(profile, entry);
      if (!entry || !model)
        return Object.assign(profile, {
          available: false,
          unavailableReason: "Provider or model unavailable in this workspace.",
        });
      try {
        const selected = await resolveHostProfile(
          roster,
          profile.id,
          { provider: profile.provider, cwd, model },
          async () => entry,
        );
        return Object.assign(profile, {
          model,
          available: true,
          thinkingOptionId: selected.profile.thinkingOptionId,
        });
      } catch {
        return Object.assign(profile, {
          available: false,
          unavailableReason: "Profile settings unavailable in this workspace.",
        });
      }
    }),
  );
}

type Chat = Pick<ManagedAgent, "internal" | "owner" | "lifecycle" | "provider">;
type WaitHost = Pick<AgentManager, "waitForAgentEvent"> & { getAgent(id: string): Chat | null };
const input = z.object({
  agentIds: z.array(z.string().trim().min(1)).min(1).max(32),
  timeoutSeconds: z.number().int().positive().max(1800).optional(),
});
const row = z.object({
  agentId: z.string(),
  status: AgentStatusEnum,
  lastMessage: z.string().nullable(),
  needsPermission: z.boolean().optional(),
  timedOut: z.boolean().optional(),
});

function excerpt(message: string | null) {
  if (!message || message.length <= 4000) return message;
  return (
    message.slice(0, 3200) +
    "\n[… truncated, use get_agent_activity for more …]\n" +
    message.slice(-800)
  );
}

// Waiting can read both the status and the last reply. Keep both permissions
// mandatory even on hosts where the new tool has never been configured.
const required = ["wait_for_chats", "get_agent_status", "get_agent_activity"];
export function createChatWaitTool(
  host: WaitHost,
  callerId: string | undefined,
  enabled: (name: string) => boolean,
  policy?: RetainedToolPolicy,
): PaseoToolDefinition | undefined {
  if (!required.every(enabled)) return;
  function publicChat(id: string) {
    const chat = host.getAgent(id);
    if (!chat || chat.internal || chat.owner) throw new PaseoToolInputError("Chat unavailable.");
    return chat;
  }
  return {
    group: "orchestration",
    scope: "both",
    permission: "workspace.read",
    name: "wait_for_chats",
    title: "Wait for chats",
    description:
      "Wait for all listed chats to finish or need permission. Returns bounded replies in order. A timeout stops waiting and leaves chats running.",
    annotations: { readOnlyHint: true },
    inputSchema: input.shape,
    outputSchema: { results: z.array(row) },
    async handler(raw, { signal }) {
      signal?.throwIfAborted();
      const { agentIds, timeoutSeconds } = raw as z.infer<typeof input>;
      const provider = callerId ? publicChat(callerId).provider : undefined;
      if (
        policy &&
        !(await Promise.all(required.map((name) => policy(name, provider)))).every(Boolean)
      ) {
        throw new PaseoToolInputError("Chat waiting is disabled.");
      }
      signal?.throwIfAborted();
      const ids = [...new Set(agentIds)];
      if (callerId && ids.includes(callerId))
        throw new PaseoToolInputError("A chat cannot wait for itself.");
      for (const id of ids) publicChat(id);

      const completed = new Map<string, z.infer<typeof row>>();
      const stop = new AbortController();
      const waiting = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
      // Timeline reads may already be in flight when subscriptions are removed.
      // Race the whole gather so they cannot extend the caller's deadline.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<void>((resolve) => {
        if (timeoutSeconds) timer = setTimeout(resolve, timeoutSeconds * 1000);
      });
      const canceled = new Promise<never>((_, reject) => {
        waiting.addEventListener("abort", () => reject(waiting.reason), { once: true });
      });
      try {
        const pending = ids.map(async (agentId) => {
          const result = await host.waitForAgentEvent(agentId, {
            signal: waiting,
            waitForActive: true,
          });
          if (waiting.aborted) return;
          completed.set(agentId, {
            agentId,
            status: result.status,
            lastMessage: excerpt(result.lastMessage),
            ...(result.permission ? { needsPermission: true } : {}),
          });
        });
        await Promise.race([Promise.all(pending), deadline, canceled]);
        waiting.throwIfAborted();
        const results = agentIds.map((agentId) => {
          const chat = publicChat(agentId);
          return (
            completed.get(agentId) ?? {
              agentId,
              status: chat.lifecycle,
              lastMessage: null,
              timedOut: true,
            }
          );
        });
        return { content: [], structuredContent: { results } };
      } finally {
        clearTimeout(timer);
        stop.abort();
      }
    },
  };
}

export function registerChatWaitTool(
  tools: Map<string, PaseoToolDefinition>,
  options: {
    callerPurpose?: "interactive" | "history";
    agentManager: WaitHost;
    callerAgentId?: string;
    chatToolPolicy?: RetainedToolPolicy;
  },
  context: { lockedCwd?: string | null } | null,
  enabled: (name: string) => boolean,
) {
  if (options.callerPurpose === "history" || context?.lockedCwd) return;
  const wait = createChatWaitTool(
    options.agentManager,
    options.callerAgentId,
    enabled,
    options.chatToolPolicy,
  );
  if (wait) tools.set(wait.name, wait);
}
