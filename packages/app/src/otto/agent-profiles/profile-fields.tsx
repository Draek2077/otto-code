import type { ProfileFields } from "./identity-fields";
export { initialFields, type ProfileFields } from "./identity-fields";
import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { cueMoments, profileRoles, type CueMoment } from "@getpaseo/protocol/otto/agent-teams";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { settingsStyles } from "@/styles/settings";
import { toErrorMessage } from "@/utils/error-messages";
import { Switch } from "@/components/ui/switch";
import { SettingsRow } from "@/components/settings";
import { VoiceChoice } from "./voice-choice";

type ProfilePage = "identity" | "voice";
const pages: SegmentedControlOption<ProfilePage>[] = [
  { value: "identity", label: "Profile" },
  { value: "voice", label: "Voice cues" },
];
const moments = {
  join: { label: "Starting", example: "On it!" },
  thinking: { label: "Thinking", example: "Working on it." },
  waiting: { label: "Waiting", example: "Waiting for my teammates." },
  done: { label: "Completed", example: "All done." },
} satisfies Record<CueMoment, { label: string; example: string }>;

const styles = StyleSheet.create((theme) => ({
  fields: { gap: theme.spacing[4] },
  generate: { alignSelf: "flex-start" },
  cueInstructions: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  roles: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[1] },
}));
function RoleButton({
  role,
  selected,
  toggle,
}: {
  role: string;
  selected: boolean;
  toggle: (role: string) => void;
}) {
  const press = useCallback(() => toggle(role), [role, toggle]);
  return (
    <Button size="sm" variant={selected ? "default" : "outline"} onPress={press}>
      {role}
    </Button>
  );
}
function CueField({
  moment,
  lines,
  change,
}: {
  moment: CueMoment;
  lines?: string[];
  change: (moment: CueMoment, value: string) => void;
}) {
  const set = useCallback((v: string) => change(moment, v), [moment, change]);
  const { label, example } = moments[moment];
  return (
    <Field label={label}>
      <FormTextInput
        testID={`profile-cue-${moment}`}
        accessibilityLabel={`${label} voice cues`}
        placeholder={`e.g. ${example}`}
        multiline
        numberOfLines={Math.max(2, Math.min(4, lines?.length ?? 0))}
        initialValue={lines?.join("\n") ?? ""}
        onChangeText={set}
      />
    </Field>
  );
}
export function IdentityFields({
  serverId,
  name,
  fields,
  children,
  set,
}: {
  serverId: string;
  name: string;
  children: React.ReactNode;
  fields: ProfileFields;
  set: React.Dispatch<React.SetStateAction<ProfileFields>>;
}) {
  const client = useHostRuntimeClient(serverId);
  const [page, setPage] = useState<ProfilePage>("identity");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [version, refresh] = useState(0);
  const alive = useRef(true),
    inFlight = useRef(false),
    latest = useRef(fields);
  const latestName = useRef(name);
  latestName.current = name;
  latest.current = fields;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const generate = useCallback(
    async (kind: "prompt" | "cues") => {
      if (!client || inFlight.current || !name.trim()) return;
      const origin = fields;
      inFlight.current = true;
      setBusy(true);
      setError("");
      try {
        const palette = origin.spinner ? [origin.spinner.glowA, origin.spinner.glowB] : [];
        const result = await client.authorProfile({
          kind,
          name,
          roles: origin.roles,
          prompt: origin.personalityPrompt,
          palette,
        });
        if (!alive.current) return;
        if (latest.current !== origin || latestName.current !== name) {
          setError("The Profile changed during generation. Generate again to use the new draft.");
          return;
        }
        set((previous) =>
          result.kind === "prompt"
            ? { ...previous, personalityPrompt: result.prompt }
            : { ...previous, voiceCues: result.cues },
        );
        refresh((v) => v + 1);
      } catch (e) {
        if (alive.current) setError(toErrorMessage(e));
      } finally {
        inFlight.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [client, fields, name, set],
  );
  const genPrompt = useCallback(() => void generate("prompt"), [generate]),
    genCues = useCallback(() => void generate("cues"), [generate]);
  const toggle = useCallback(
    (role: string) =>
      set((f) => ({
        ...f,
        roles: f.roles.includes(role) ? f.roles.filter((r) => r !== role) : [...f.roles, role],
      })),
    [set],
  );
  const prompt = useCallback((v: string) => set((f) => ({ ...f, personalityPrompt: v })), [set]);
  const change = useCallback(
    (m: CueMoment, v: string) =>
      set((f) => ({
        ...f,
        voiceCues: {
          ...f.voiceCues,
          [m]: v
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        },
      })),
    [set],
  );
  const changeVoice = useCallback(
    (v: ProfileFields["voice"]) => set((f) => ({ ...f, voice: v })),
    [set],
  );
  const memory = useCallback(
    (value: boolean) => set((f) => ({ ...f, memoryEnabled: value })),
    [set],
  );
  const globalPrompt = useCallback(
    (value: boolean) => set((f) => ({ ...f, respectGlobalAppendPrompt: value })),
    [set],
  );
  const colors = useCallback(
    (key: "glowA" | "glowB", value: string) =>
      set((f) => {
        const spinner = { glowA: "", glowB: "", ...f.spinner, [key]: value.trim() };
        return { ...f, spinner: spinner.glowA || spinner.glowB ? spinner : undefined };
      }),
    [set],
  );
  const glowA = useCallback((v: string) => colors("glowA", v), [colors]),
    glowB = useCallback((v: string) => colors("glowB", v), [colors]);
  return (
    <View style={styles.fields}>
      <SegmentedControl options={pages} value={page} onValueChange={setPage} fill touchLine />
      {page === "identity" ? (
        <>
          {children}
          <Field label="Roles">
            <View style={styles.roles}>
              {profileRoles.map((role) => (
                <RoleButton
                  key={role}
                  role={role}
                  selected={fields.roles.includes(role)}
                  toggle={toggle}
                />
              ))}
            </View>
          </Field>
          <Field label="Spinner start color">
            <FormTextInput
              initialValue={fields.spinner?.glowA ?? ""}
              placeholder="#RRGGBB"
              onChangeText={glowA}
            />
          </Field>
          <Field label="Spinner end color">
            <FormTextInput
              initialValue={fields.spinner?.glowB ?? ""}
              placeholder="#RRGGBB"
              onChangeText={glowB}
            />
          </Field>
          <SettingsRow label="Remember lessons">
            <Switch
              accessibilityLabel="Remember lessons"
              value={fields.memoryEnabled}
              onValueChange={memory}
            />
          </SettingsRow>
          <SettingsRow label="Include the host's additional instructions">
            <Switch
              value={fields.respectGlobalAppendPrompt}
              onValueChange={globalPrompt}
              accessibilityLabel="Include the host's additional instructions"
            />
          </SettingsRow>
          <Field label="Profile prompt">
            <FormTextInput
              key={version}
              multiline
              initialValue={fields.personalityPrompt}
              onChangeText={prompt}
            />
          </Field>
          <Button
            style={styles.generate}
            size="sm"
            variant="outline"
            disabled={busy || !name.trim()}
            onPress={genPrompt}
          >
            Generate prompt
          </Button>
        </>
      ) : (
        <>
          <VoiceChoice serverId={serverId} voice={fields.voice} change={changeVoice} />
          <Text style={styles.cueInstructions}>
            Enter one phrase per line. Otto picks one when the chat changes state. Leave a field
            blank to silence that cue.
          </Text>
          {cueMoments.map((m) => (
            <CueField key={m + version} moment={m} lines={fields.voiceCues[m]} change={change} />
          ))}
          <Button
            style={styles.generate}
            size="sm"
            variant="outline"
            disabled={busy || !name.trim()}
            onPress={genCues}
          >
            Generate voice lines
          </Button>
        </>
      )}
      {!!error && <Text style={settingsStyles.rowError}>{error}</Text>}
    </View>
  );
}
