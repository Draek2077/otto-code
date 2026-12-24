import { OTTO_OPENAI_PROVIDER_LABEL } from "../provider-identity";
import type { HostFeatureName } from "@/runtime/host-features";
import type { HostSectionSlug } from "@/utils/host-routes";

export interface HostScreen {
  pluginId: string;
  screenId: string;
  section: HostSectionSlug;
  title: string;
  hint: string;
  group?: "Project storage" | "Git providers";
  providerId?: string;
  feature?: HostFeatureName;
  /** The registered form is the entire section, with no intermediate list. */
  root?: boolean;
  /** The registered form appears alongside the section's built-in settings. */
  inline?: boolean;
}

// Only explicit built-ins can supply a first-party Settings destination. An
// unrelated extension with a matching screen name still belongs to Extensions.
export const hostScreens: readonly HostScreen[] = [
  {
    pluginId: "otto-brain",
    screenId: "brain",
    section: "brain",
    title: "Brain",
    hint: "Local and remote models, runtimes and security.",
    feature: "ottoBrain",
    root: true,
  },
  {
    pluginId: "otto-integrations",
    screenId: "connectors",
    section: "connectors",
    title: "Connectors",
    hint: "Accounts, MCP connections and tools for your agents.",
    root: true,
  },
  {
    pluginId: "otto-openai-compatible-provider",
    screenId: "connection",
    section: "providers",
    providerId: "openai-compatible",
    title: OTTO_OPENAI_PROVIDER_LABEL,
    hint: "Endpoints, API keys and models on this host.",
  },
  {
    pluginId: "otto-speech",
    screenId: "speech",
    section: "agents",
    inline: true,
    title: "Speech",
    hint: "Recognition, spoken replies, voices and playback.",
    feature: "ottoSpeech",
  },
  {
    pluginId: "otto-integrations",
    screenId: "atlassian",
    section: "workspaces",
    group: "Git providers",
    title: "Atlassian account",
    hint: "Authorization shared by Jira and Bitbucket.",
  },
  {
    pluginId: "otto-integrations",
    screenId: "bitbucket",
    section: "workspaces",
    group: "Git providers",
    title: "Bitbucket connections",
    hint: "Manage connections to Bitbucket Cloud.",
  },
  {
    pluginId: "otto-project-knowledge",
    screenId: "knowledge",
    section: "workspaces",
    group: "Project storage",
    title: "Knowledge",
    hint: "Choose a project to manage Knowledge storage and maintenance.",
    feature: "ottoKnowledge",
  },
  {
    pluginId: "otto-artifacts",
    screenId: "artifacts",
    section: "workspaces",
    group: "Project storage",
    title: "Artifacts storage",
    hint: "Choose the host default and project overrides for new artifacts.",
    feature: "ottoArtifacts",
  },
  {
    pluginId: "otto-workflows",
    screenId: "workflows",
    section: "workspaces",
    group: "Project storage",
    title: "Workflow storage",
    hint: "Choose the host default and project overrides for new workflow documents.",
    feature: "ottoWorkflows",
  },
  {
    pluginId: "otto-schedules",
    screenId: "schedules",
    section: "workspaces",
    group: "Project storage",
    title: "Schedules storage",
    hint: "Choose the host default for new schedules. Set overrides in Project Settings.",
    feature: "scheduleTargets",
  },
];

export function hostScreen(pluginId: string, screenId: string) {
  return hostScreens.find((item) => item.pluginId === pluginId && item.screenId === screenId);
}

export function screenForSection(section: HostSectionSlug, feature?: string) {
  return hostScreens.find(
    (item) => item.section === section && (item.root ? !feature : item.screenId === feature),
  );
}

export function registeredHostScreens(
  serverId: string | null,
  plugins: readonly { serverId: string; id: string; settingsScreens: readonly { id: string }[] }[],
  features: ReadonlySet<HostFeatureName>,
) {
  if (!serverId || !features.has("pluginSettings")) return [];
  return hostScreens.filter(
    (item) =>
      (!item.feature || features.has(item.feature)) &&
      plugins.some(
        (plugin) =>
          plugin.serverId === serverId &&
          plugin.id === item.pluginId &&
          plugin.settingsScreens.some((screen) => screen.id === item.screenId),
      ),
  );
}

export function hasSpeechSettings(screens: readonly HostScreen[]) {
  return screens.some(
    (screen) => screen.pluginId === "otto-speech" && screen.screenId === "speech",
  );
}

export function sectionAvailable(
  section: string,
  screens: readonly HostScreen[],
  features: ReadonlySet<HostFeatureName>,
) {
  if (section === "voice") return !hasSpeechSettings(screens);
  if (section === "teams") return features.has("ottoAgentTeams");
  if (section === "brain" || section === "connectors")
    return screens.some((screen) => screen.section === section);
  return true;
}
