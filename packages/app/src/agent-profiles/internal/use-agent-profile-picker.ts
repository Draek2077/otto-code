import type { AgentProfile } from "@getpaseo/protocol/messages";
import { useHostFeature } from "@/runtime/host-features"; // OTTO(agent-teams)
import { chatterChoices } from "@/otto/agent-profiles/chat-choices";
import { activeTeam } from "@getpaseo/protocol/otto/agent-teams"; // OTTO(agent-teams)
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { mergeCreateAgentSelectionPreferences } from "@/create-agent-preferences/preferences";
import { applyLiveAgentConfig } from "@/composer/agent-mutations";
import { useFormPreferences } from "@/hooks/use-form-preferences";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useSessionStore } from "@/stores/session-store";
import { useToast } from "@/contexts/toast-context";
import { toErrorMessage } from "@/utils/error-messages";
import { showProviderNoticeToast } from "@/utils/provider-notice-toast";
import {
  materializeAgentProfile,
  reconcileMaterializedProfileMode,
  toAgentConfigApply,
  type MaterializedAgentProfile,
} from "./materialize-profile";
import { selectApplicableProfiles } from "./applicable-profiles";
import { buildAgentProfileTags } from "./profile-summary";
import { useAgentProfiles } from "./use-agent-profiles";
import { chatProfileLabels } from "@/otto/chat/identity/profile-binding"; // OTTO(chat-profile): only accepted Profile selections change persisted appearance.

// OTTO(agent-teams): a host-bound profile must resolve its configured model on this host.
function materializeAvailableProfile(
  profile: AgentProfile,
  entries: ReturnType<typeof useProvidersSnapshot>["entries"],
  extended: boolean,
) {
  if (extended && profile.model) {
    const entry = entries?.find((item) => item.provider === profile.provider);
    if (!entry?.models?.some((model) => model.id === profile.model)) return null;
  }
  const resolved = materializeAgentProfile(profile);
  if (extended && resolved.chatProfile) resolved.chatProfile.hostBinding = true;
  return resolved;
}

/** The draft composer owns profile application as one state transition. */
export interface DraftAgentProfileControls {
  applyProfile: (profile: MaterializedAgentProfile) => void;
}

export type AgentProfileApplyTarget =
  | {
      kind: "agent";
      agentId: string;
      availableModeIds: readonly string[] | null;
      currentProvider?: string | null;
      isSwitchInFlight?: () => boolean;
      onApplySameProvider?: () => void;
      onStageProviderSwitch?: (profile: MaterializedAgentProfile) => void;
    }
  | { kind: "draft"; controls: DraftAgentProfileControls };

/** Everything the model picker renders for one profile. It never sees the profile itself. */
export interface AgentProfilePickerRow {
  id: string;
  provider: string;
  /** Empty when the profile names no model. */
  modelId: string;
  /** Icon registry key and identity colour; either may be empty for the default glyph. */
  icon: string;
  color: string;
  name: string;
  /** "Claude Code · Opus 5 · Plan · Think hard" */
  summary: string;
}

export interface AgentProfilePicker {
  currentName?: string;
  teamName?: string;
  rows: AgentProfilePickerRow[];
  applyProfile: (profileId: string) => void;
  /** What a picked profile configures: a running agent, or the draft of a new one. */
  target: AgentProfileApplyTarget["kind"];
}

export interface UseAgentProfilePickerInput {
  serverId: string | null;
  /**
   * Providers this composer can actually run; pass a stable reference. A profile
   * naming anything else is hidden rather than shown as a row that cannot do
   * what it says — a live agent is one provider's process and cannot switch, and
   * the draft form ignores a provider the host does not offer.
   */
  selectedProfileName?: string;
  availableProviders: readonly string[];
  target: AgentProfileApplyTarget;
}

/**
 * The agent-profiles section of the model picker: the rows to draw, and what
 * pressing one does. A supported host returns an empty row list when there is
 * nothing applicable so the picker can retain its settings shortcut without
 * pinning an empty section. Unsupported or still-loading hosts return `null`.
 */
export function useAgentProfilePicker(
  input: UseAgentProfilePickerInput,
): AgentProfilePicker | null {
  const { serverId, availableProviders, target } = input;
  const { t } = useTranslation();
  const extended = useHostFeature(serverId, "ottoAgentTeams"); // OTTO(agent-teams)
  const { profiles, teams, isSupported } = useAgentProfiles(serverId);
  // Profiles are host config, so their labels read from the host-wide catalog
  // rather than a workspace's. That is also the key the settings section uses,
  // so every composer on a host shares one query instead of adding its own.
  const { entries } = useProvidersSnapshot(serverId, { cwd: null });
  const { updatePreferences } = useFormPreferences();
  const client = useSessionStore((state) => state.sessions[serverId ?? ""]?.client ?? null);
  const toast = useToast();

  const applicableProfiles = useMemo(() => {
    if (!isSupported || !profiles) {
      return [];
    }
    const team = activeTeam(teams);
    const visible = selectApplicableProfiles(profiles, availableProviders);
    if (!extended) return visible;
    const chatters = chatterChoices(team, visible).choices;
    // A Paseo Profile with no Otto role metadata is still an explicit choice outside a Team.
    return team ? chatters : [...chatters, ...visible.filter((p) => p.roles === undefined)];
  }, [availableProviders, extended, isSupported, profiles, teams]);

  const formatFeatureCount = useCallback(
    (count: number) =>
      count === 1
        ? t("settings.host.agentProfiles.featureCountOne", { count })
        : t("settings.host.agentProfiles.featureCount", { count }),
    [t],
  );

  const systemPromptLabel = t("settings.host.agentProfiles.systemPromptLabel");

  const rows = useMemo<AgentProfilePickerRow[]>(
    () =>
      applicableProfiles.map((profile) => ({
        id: profile.id,
        provider: profile.provider,
        modelId: profile.model?.trim() ?? "",
        icon: profile.icon ?? "",
        color: profile.color ?? "",
        name: profile.name,
        summary: buildAgentProfileTags({
          profile,
          entries,
          formatFeatureCount,
          systemPromptLabel,
        })
          .map((tag) => tag.label)
          .join(" · "),
      })),
    [applicableProfiles, entries, formatFeatureCount, systemPromptLabel],
  );

  const persistSelection = useCallback(
    (resolved: MaterializedAgentProfile) => {
      void updatePreferences((current) =>
        mergeCreateAgentSelectionPreferences({
          preferences: current,
          provider: resolved.provider,
          modelId: resolved.modelId,
          modeId: resolved.modeId,
          thinkingOptionId: resolved.thinkingOptionId,
          ...(Object.keys(resolved.options).length > 0 ? { options: resolved.options } : {}),
        }),
      ).catch((error) => {
        console.warn("[useAgentProfilePicker] persist profile selection failed", error);
      });
    },
    [updatePreferences],
  );

  const applyProfile = useCallback(
    (profileId: string) => {
      const profile = applicableProfiles.find((entry) => entry.id === profileId);
      if (!profile) {
        return;
      }
      const resolved = materializeAvailableProfile(profile, entries, extended);
      if (!resolved) {
        toast.error("This Profile's model is unavailable on this host.");
        return;
      }
      if (target.kind === "draft") {
        target.controls.applyProfile(resolved);
        return;
      }

      if (
        target.onStageProviderSwitch &&
        (target.isSwitchInFlight?.() ||
          (target.currentProvider && resolved.provider !== target.currentProvider))
      ) {
        target.onStageProviderSwitch(resolved);
        return;
      }

      target.onApplySameProvider?.();
      // OTTO(agent-teams): a host-bound profile cannot silently fall back to a different mode.
      const reconciled =
        extended && !resolved.modeId
          ? resolved
          : reconcileMaterializedProfileMode(resolved, target.availableModeIds);
      if (!reconciled || (extended && reconciled.modeId !== resolved.modeId)) {
        toast.error("This Profile mode is unavailable in the current chat.");
        return;
      }
      if (!client || !serverId) {
        return;
      }
      void applyLiveAgentConfig({
        serverId,
        agentId: target.agentId,
        config: extended ? { ottoProfileId: profile.id } : toAgentConfigApply(reconciled), // OTTO(agent-teams)
        expectedProvider: target.currentProvider ?? undefined,
      })
        .then(async (notice) => {
          if (!extended) {
            await client.updateAgent(target.agentId, {
              labels: chatProfileLabels(reconciled.chatProfile),
            });
            persistSelection(reconciled);
          }
          return showProviderNoticeToast(toast, notice);
        })
        .catch((error) => {
          console.warn("[useAgentProfilePicker] applyAgentConfig failed", error);
          toast.error(toErrorMessage(error));
        });
    },
    [applicableProfiles, client, entries, extended, persistSelection, serverId, target, toast],
  );

  return useMemo(
    () =>
      isSupported && profiles !== null
        ? {
            rows,
            applyProfile,
            target: target.kind,
            teamName: activeTeam(teams)?.name,
            currentName: input.selectedProfileName,
          }
        : null,
    [applyProfile, isSupported, profiles, rows, target.kind, teams, input.selectedProfileName],
  );
}
