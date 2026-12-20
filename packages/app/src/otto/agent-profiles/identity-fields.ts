import { profileRoles, ProfileVoice, ProfileCues } from "@getpaseo/protocol/otto/agent-teams";
import type { AgentProfile } from "@getpaseo/protocol/messages";
import { parseEffortLevel } from "@getpaseo/protocol/otto/profile-effort";
function initialFields(profile?: AgentProfile) {
  const colors = profile?.spinner;
  const spinner =
    colors &&
    typeof colors === "object" &&
    "glowA" in colors &&
    "glowB" in colors &&
    typeof colors.glowA === "string" &&
    typeof colors.glowB === "string"
      ? { glowA: colors.glowA, glowB: colors.glowB }
      : undefined;
  const voice = ProfileVoice.safeParse(profile?.voice);
  const cues = ProfileCues.safeParse(profile?.voiceCues);
  const defaultRoles = profile ? [] : [...profileRoles];
  return {
    roles: Array.isArray(profile?.roles)
      ? profile.roles
          .filter((role): role is string => typeof role === "string")
          .map((role) => (role === "worker" ? "coder" : role))
      : defaultRoles,
    spinner,
    memoryEnabled: profile?.memoryEnabled !== false,
    respectGlobalAppendPrompt: profile?.respectGlobalAppendPrompt !== false,
    personalityPrompt:
      typeof profile?.personalityPrompt === "string" ? profile.personalityPrompt : "",
    voice: voice.success ? voice.data : undefined,
    voiceCues: cues.success ? cues.data : {},
  };
}
export type ProfileFields = ReturnType<typeof initialFields>;
export { initialFields };
export function extendProfile<T extends { thinkingOptionId?: string }>(
  value: T,
  identity: ProfileFields,
) {
  if (
    identity.spinner &&
    ![identity.spinner.glowA, identity.spinner.glowB].every((color) =>
      /^#[0-9a-f]{6}$/i.test(color),
    )
  ) {
    throw new Error(
      "Enter both spinner colors as six-digit hex colors, or clear both to use the provider colors.",
    );
  }
  return {
    ...value,
    ...identity,
    effortLevel: value.thinkingOptionId
      ? (parseEffortLevel(value.thinkingOptionId) ?? undefined)
      : undefined,
  };
}
