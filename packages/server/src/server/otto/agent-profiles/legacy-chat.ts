import { z } from "zod";
import {
  ProfileBinding,
  presentationLabel,
  profileRoles,
} from "@getpaseo/protocol/otto/agent-teams";
import type { StoredAgentRecord } from "../../agent/agent-storage.js";

// COMPAT(otto09ChatProfile): added in v0.10.0, review after 2027-05-18.
// Match the frozen 0.9.35 role text exactly. A prefix match could mistake a
// user's own instructions for a generated prompt and remove them on switch.
// Use the current tool names only in an exact match for the generated directive.
const ORCHESTRATOR_METHOD_DIRECTIVE =
  "You are the orchestrator - the team's sole conductor. Choose tools because the task needs their specific capability, never because a tool is available or named. " +
  "Do a small, self-contained task directly. Use create_chat only for an independently executable piece of active work that benefits from its own chat. Use suggest_task only to preserve a concrete, out-of-scope follow-up for later. Use start_workflow only when the active work needs a declared multi-chat Workflow with daemon-managed fan-out, gathering, judging, loops, or approval gates. " +
  "For work that genuinely needs a Workflow: (1) if the shape is unclear, dispatch research and planning chats; (2) declare the Workflow with start_workflow - phases typed research/plan/implement/design/verify/gate/deliver, fanning out where several angles help and attaching a judger to grade them, looping until enough pass; (3) put a gate before irreversible or costly steps so the user approves; (4) synthesize the passing results into the deliverable. " +
  "Every phase maps to a teammate's role; if the active team lacks a role a phase needs, say so plainly and stop rather than papering over the gap.";

function legacyDirective(roles: string[]) {
  const normalized = profileRoles.filter(
    (role) => roles.includes(role) || (role === "coder" && roles.includes("worker")),
  );
  if (!normalized.length) return undefined;
  const roleList = normalized.join(", ");
  if (normalized.includes("orchestrator")) {
    return `${ORCHESTRATOR_METHOD_DIRECTIVE} (Your roles: ${roleList}.)`;
  }
  if (normalized.some((role) => ["chatter", "artificer", "scheduler"].includes(role))) {
    return `You are a coordinator personality (roles: ${roleList}). You front interactive work and may delegate when the task benefits from it: use list_agent_profiles to see who else is available, then either do the work directly, create a child chat for an independent active piece, or hand off genuinely multi-chat work to the team's orchestrator.`;
  }
  return `You are a focused personality (roles: ${roleList}). Someone is waiting on this specific task - stay on it and finish it. You can still call list_agent_profiles to see the roster, but don't create child chats or start side workflows unless it is genuinely essential to completing this job.`;
}

const snapshot = z.object({
  profileId: z.string().min(1).optional(),
  personalityId: z.string().min(1).optional(),
  name: z.string().min(1),
  provider: z.string(),
  systemPrompt: z.string().optional(),
  respectGlobalAppendPrompt: z.boolean(),
  roles: z.array(z.string()).default([]),
  spinner: ProfileBinding.shape.spinner,
  voice: z.object({ provider: z.string(), model: z.string(), name: z.string() }).optional(),
});
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function importedPrompt(profile: z.infer<typeof snapshot>, team: unknown, stored?: string | null) {
  const base = [typeof team === "string" ? team : undefined, profile.systemPrompt]
    .filter(Boolean)
    .join("\n\n");
  const directive = legacyDirective(profile.roles);
  // Preserve the original snapshot on disk. Never replace tool names inside
  // the Team or Profile text, even if it includes an identical example.
  if (directive && stored === [base, directive].filter(Boolean).join("\n\n")) {
    const current = directive
      .replace(
        ORCHESTRATOR_METHOD_DIRECTIVE,
        "Coordinate work according to the task. Handle small tasks directly. Use create_agent for independent work and suggest_task for a later follow-up. For managed multi-chat work, discover the reviewed operations with workflow_catalog and use workflow_operation with its exact schema. Identify missing Team roles, get approval before costly or irreversible steps and synthesize the results.",
      )
      .replace("create_chat", "create_agent")
      .replace("list_agent_profiles", "list_profiles");
    return { owned: true, prompt: [base, current].filter(Boolean).join("\n\n") };
  }
  if (stored === profile.systemPrompt || stored === base) {
    return { owned: true, prompt: stored ?? base };
  }
  return { owned: false, prompt: base };
}

export function restoreChatProfile(raw: unknown, record: StoredAgentRecord): StoredAgentRecord {
  const config = record.config;
  if (
    !config ||
    config.ottoProfile ||
    !object(raw) ||
    !object(raw.config) ||
    raw.config.ottoProfileImported === true ||
    record.labels["otto.profile"] !== undefined
  )
    return record;
  const previous = raw.config;
  const value =
    previous.profileSnapshot === undefined
      ? previous.personalitySnapshot
      : previous.profileSnapshot;
  if (!value) return record;
  const parsed = snapshot.safeParse(value);
  if (!parsed.success || parsed.data.provider !== record.provider) return record;
  const profile = parsed.data;
  const id = profile.profileId ?? profile.personalityId;
  if (!id) return record;
  const team = object(previous.teamSnapshot) ? previous.teamSnapshot.teamPrompt : undefined;
  const { owned, prompt } = importedPrompt(profile, team, config.systemPrompt);
  const binding: ProfileBinding = {
    id,
    name: profile.name,
    prompt,
    respectGlobal: profile.respectGlobalAppendPrompt,
    spinner: profile.spinner,
    voice: profile.voice,
  };
  config.ottoProfile = binding;
  if (owned) config.systemPrompt = undefined;
  record.labels["otto.profile"] = presentationLabel(binding);
  return record;
}

// The raw snapshots remain available for recovery. A later explicit unbind
// must survive restart even if the first write was the unbind itself.
export function markImportedChatProfile(saved: unknown) {
  if (
    object(saved) &&
    object(saved.config) &&
    (saved.config.profileSnapshot || saved.config.personalitySnapshot)
  ) {
    Object.defineProperty(saved.config, "ottoProfileImported", {
      value: true,
      enumerable: true,
      configurable: true,
    });
  }
}
