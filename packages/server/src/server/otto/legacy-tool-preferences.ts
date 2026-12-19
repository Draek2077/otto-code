import { z } from "zod";
import { PASEO_TOOL_CATALOG } from "@getpaseo/protocol/paseo-tool-presentation/catalog";
import { ProviderPaseoToolsPolicySchema } from "@getpaseo/protocol/provider-config";

// COMPAT(otto09ProviderTools): added in v0.10.0, review after 2027-06-19.
// These are exclusions only. A renamed operation must not become available
// merely because its old name disappeared. Never dispatch through this map.
const renamed = new Map<string, string>([
  ["create_chat", "create_agent"],
  ["list_chats", "list_agents"],
  ["get_chat_status", "get_agent_status"],
  ["get_chat_activity", "get_agent_activity"],
  ["send_chat_prompt", "send_agent_prompt"],
  ["set_chat_mode", "set_agent_mode"],
  ["cancel_chat", "cancel_agent"],
  ["update_chat", "update_agent"],
  ["archive_chat", "archive_agent"],
  ["delete_chat", "kill_agent"],
  ["list_agent_profiles", "list_profiles"],
  ["list_worktrees", "list_workspaces"],
  ["create_worktree", "create_workspace"],
  ["archive_worktree", "archive_workspace"],
  ["query_project_knowledge", "list_project_knowledge"],
]);
const knowledgeWrites = new Set([
  "append_project_knowledge_evidence",
  "bootstrap_project_knowledge",
  "delete_project_knowledge",
  "record_project_charter",
  "record_project_knowledge",
  "record_project_reference",
  "set_project_knowledge_status",
  "update_project_delivery",
  "update_project_knowledge_root",
  "update_project_knowledge_truth",
  "update_project_reference",
]);
const derived = new Set([
  "orchestration",
  "knowledge",
  "memory",
  "permissions",
  "providers",
  "tasks",
  "voice",
]);
const legacyPolicy = z.object({
  ottoTools: ProviderPaseoToolsPolicySchema.optional(),
  ottoToolGroups: z.array(z.string()).optional(),
  ottoToolGroupsV2: z.array(z.string()).optional(),
});

function groupFor(name: string) {
  if (name.startsWith("browser_")) return "browser";
  if (name.includes("terminal")) return "terminals";
  if (name.includes("schedule") || name.includes("heartbeat")) return "schedules";
  if (name.includes("workspace")) return "workspace";
  if (name.includes("widget")) return "widgets";
  if (name.includes("lesson")) return "memory";
  if (name.includes("permission")) return "permissions";
  if (name.includes("task")) return "tasks";
  if (name.includes("provider") || name === "list_models") return "providers";
  if (name === "speak") return "voice";
  return "agents";
}

// Only pre-split "agents" selections inherit the old subgroups. An
// explicit V2 list (including an empty one) is always authoritative.
export function retainedGroupEnabled(group: string, v2?: string[], legacy?: string[]) {
  const selected = v2 ?? legacy;
  if (!selected || selected.includes(group)) return true;
  if (group === "workspaces" && selected.includes("workspace")) return true;
  return v2 === undefined && derived.has(group) && selected.includes("agents");
}

export function legacyToolDisabled(names: readonly string[] | undefined, name: string) {
  return (
    names?.some(
      (old) =>
        old === name ||
        renamed.get(old) === name ||
        (name === "manage_project_knowledge" && knowledgeWrites.has(old)),
    ) ?? false
  );
}

export function transferProviderPolicy(
  entry: Record<string, unknown>,
): Record<string, unknown> | null {
  const retained = Object.fromEntries(
    Object.keys(legacyPolicy.shape)
      .filter((key) => Object.hasOwn(entry, key))
      .map((key) => [key, entry[key]]),
  );
  if (!Object.keys(retained).length) return null;
  const saved = legacyPolicy.safeParse(retained);
  const current = ProviderPaseoToolsPolicySchema.parse(entry.paseoTools ?? {});
  // An unreadable old restriction cannot safely turn into unrestricted access.
  if (!saved.success) entry.paseoTools = { ...current, enabled: false };
  else {
    const old = saved.data;
    const disabled = new Set(current.disabledTools);
    for (const name of old.ottoTools?.disabledTools ?? []) {
      disabled.add(name);
      const next = renamed.get(name);
      if (next) disabled.add(next);
      if (knowledgeWrites.has(name)) disabled.add("manage_project_knowledge");
    }
    for (const name of Object.keys(PASEO_TOOL_CATALOG)) {
      if (!retainedGroupEnabled(groupFor(name), old.ottoToolGroupsV2, old.ottoToolGroups))
        disabled.add(name);
    }
    const groups = old.ottoToolGroupsV2 ?? old.ottoToolGroups;
    entry.paseoTools = {
      ...current,
      ...(old.ottoTools?.enabled === false || groups?.length === 0 ? { enabled: false } : {}),
      ...(disabled.size ? { disabledTools: [...disabled] } : {}),
    };
  }
  for (const key of Object.keys(retained)) delete entry[key];
  return retained;
}
