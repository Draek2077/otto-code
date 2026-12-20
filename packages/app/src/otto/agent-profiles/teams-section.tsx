import { missingStarters } from "@getpaseo/protocol/otto/starter-roster";
import { useToast } from "@/contexts/toast-context";
import { useCallback, useMemo, useState, useLayoutEffect, useRef } from "react";
import { Text, View } from "react-native";
import type { Team } from "@getpaseo/protocol/otto/agent-teams";
import type { AgentProfile } from "@getpaseo/protocol/messages";
import { SettingsCard, SettingsRow, SettingsDetailRow } from "@/components/settings";
import { SettingsSection } from "@/components/settings/headings/settings-section";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { PageLayout } from "@/components/page-layout";
import { useContainerWidthBelow } from "@/hooks/use-container-width";
import { SearchField } from "@/components/ui/search-field";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import ArrowDown from "lucide-react-native/icons/arrow-down";
import Plus from "lucide-react-native/icons/plus";
import { withUnistyles } from "react-native-unistyles";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { IDENTITY_COLOR_NAMES, identityColor } from "@/styles/identity-colors";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useRouter } from "expo-router";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { generateAgentProfileId } from "@/agent-profiles/internal/profile-id";
import { confirmDialog } from "@/utils/confirm-dialog";
import { toErrorMessage } from "@/utils/error-messages";
import { settingsStyles } from "@/styles/settings";
import { StyleSheet } from "react-native-unistyles";

const Up = withUnistyles(ArrowUp);
const Down = withUnistyles(ArrowDown);
interface Guard {
  isDirty: () => boolean;
  confirmDiscard: () => Promise<boolean>;
}
type Register = (guard: Guard | null) => void;
const styles = StyleSheet.create((theme) => ({
  split: { flex: 1, flexDirection: "row", minHeight: 0 },
  pane: { flex: 1, minWidth: 0, minHeight: 0 },
  editor: { flex: 1.4, minWidth: 0, minHeight: 0 },
  divider: { borderLeftWidth: 1, borderLeftColor: theme.colors.border },
  order: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
  roster: { gap: theme.spacing[4] },
  fields: { gap: theme.spacing[3] },
  footer: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
    gap: theme.spacing[2],
  },
  actions: {
    flexDirection: "row",
    gap: theme.spacing[2],
    justifyContent: "flex-end",
    alignItems: "center",
    flexWrap: "wrap",
  },
  palette: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: theme.spacing[1] },
  swatch: {
    padding: theme.spacing[1],
    borderRadius: theme.borderRadius.full,
    borderWidth: 2,
    borderColor: "transparent",
  },
  selected: { borderColor: theme.colors.foreground },
  dot: {
    width: 20,
    height: 20,
    borderRadius: theme.borderRadius.full,
    borderColor: theme.colors.border,
    borderWidth: 1,
  },
  hover: { backgroundColor: theme.colors.surface2 },
  hint: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  selectedTeam: { backgroundColor: theme.colors.surface2 },
}));
function Swatch({
  name,
  value,
  select,
}: {
  name: (typeof IDENTITY_COLOR_NAMES)[number];
  value: string;
  select: (color: string) => void;
}) {
  const color = identityColor(name);
  const selected = color === value.toLowerCase();
  const press = useCallback(() => select(color), [color, select]);
  const state = useMemo(() => ({ selected }), [selected]);
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={"Team color " + name}
      accessibilityState={state}
      style={[styles.swatch, selected && styles.selected]}
      highlightStyle={styles.hover}
      onPress={press}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
    </PressHighlight>
  );
}
function rolesOf(profile: AgentProfile): string[] {
  return Array.isArray(profile.roles)
    ? profile.roles.filter((role): role is string => typeof role === "string")
    : [];
}

function MemberRow({
  profile,
  selected,
  toggle,
  priority,
  move,
  count,
}: {
  profile: AgentProfile;
  selected: boolean;
  toggle: (id: string) => void;
  priority: number;
  count: number;
  move: (id: string, step: number) => void;
}) {
  const change = useCallback(() => toggle(profile.id), [toggle, profile.id]);
  const up = useCallback(() => move(profile.id, -1), [move, profile.id]),
    down = useCallback(() => move(profile.id, 1), [move, profile.id]);
  return (
    <SettingsRow
      label={profile.name}
      hint={[rolesOf(profile).join(", ") || "No roles", profile.provider, profile.model]
        .filter(Boolean)
        .join(" · ")}
    >
      <View style={styles.order}>
        {selected && count > 1 && (
          <>
            <ToolbarButton
              compact
              onPress={up}
              disabled={priority === 0}
              label={`Move ${profile.name} up`}
            >
              <Up size={16} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
            <ToolbarButton
              compact
              onPress={down}
              disabled={priority === count - 1}
              label={`Move ${profile.name} down`}
            >
              <Down size={16} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
          </>
        )}
        <Switch value={selected} onValueChange={change} accessibilityLabel={profile.name} />
      </View>
    </SettingsRow>
  );
}

function TeamRow({
  team,
  profiles,
  edit,
  selected,
}: {
  team: Team;
  profiles: Map<string, AgentProfile>;
  edit: (team: Team) => void;
  selected: boolean;
}) {
  const open = useCallback(() => edit(team), [edit, team]);
  const names = (team.memberIds ?? []).map((id) => profiles.get(id)?.name ?? "Unavailable profile");
  const color = team.avatar?.color;
  const leading = useMemo(
    () => (color ? <View style={[styles.dot, { backgroundColor: color }]} /> : undefined),
    [color],
  );
  return (
    <View style={selected ? styles.selectedTeam : undefined}>
      <SettingsDetailRow
        label={team.name}
        leading={leading}
        hint={names.length ? names.join(", ") : "No members"}
        summary={String(names.length)}
        onPress={open}
        testID={"settings-team-" + team.id}
      />
    </View>
  );
}
interface Edit {
  team: Team;
  base: Team[];
  isNew: boolean;
}
function teamChanged(team: Team, name: string, prompt: string, color: string, ids: string[]) {
  return (
    name !== team.name ||
    prompt !== (team.teamPrompt ?? "") ||
    color !== (team.avatar?.color ?? "") ||
    JSON.stringify(ids) !== JSON.stringify(team.memberIds ?? [])
  );
}

function Editor({
  edit,
  profiles,
  save,
  close,
  register,
}: {
  edit: Edit;
  profiles: AgentProfile[];
  save: (edit: Edit, team: Team | null) => Promise<void>;
  close: () => void;
  register: Register;
}) {
  const [name, setName] = useState(edit.team.name),
    [prompt, setPrompt] = useState(edit.team.teamPrompt ?? ""),
    [color, setColor] = useState(edit.team.avatar?.color ?? ""),
    [ids, setIds] = useState(edit.team.memberIds ?? []);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [colorKey, setColorKey] = useState(0);
  const chooseColor = useCallback((next: string) => {
    setColor(next);
    setColorKey((key) => key + 1);
  }, []);
  const bottom = useSafeAreaInsets().bottom;
  const dirty = teamChanged(edit.team, name, prompt, color, ids);
  const confirmLeave = useCallback(async () => {
    if (busy) return false;
    if (!dirty) return true;
    return confirmDialog({
      title: "Discard team changes?",
      message: "Your changes to this team will be lost.",
      confirmLabel: "Discard changes",
      destructive: true,
    });
  }, [busy, dirty]);
  useLayoutEffect(() => {
    register({ isDirty: () => dirty || busy, confirmDiscard: confirmLeave });
    return () => register(null);
  }, [busy, dirty, register, confirmLeave]);
  const cancel = useCallback(async () => {
    if (await confirmLeave()) close();
  }, [confirmLeave, close]);
  const toggle = useCallback(
    (id: string) =>
      setIds((current) =>
        current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
      ),
    [],
  );
  const ordered = useMemo(() => {
    const available = new Map(profiles.map((p) => [p.id, p]));
    const members = ids.flatMap((id) => available.get(id) ?? []);
    const selected = new Set(ids);
    const term = query.trim().toLowerCase();
    return [...members, ...profiles.filter((p) => !selected.has(p.id))].filter((p) =>
      [p.name, ...rolesOf(p), p.provider, p.model].join(" ").toLowerCase().includes(term),
    );
  }, [profiles, ids, query]);
  const move = useCallback(
    (id: string, step: number) =>
      setIds((current) => {
        const index = current.indexOf(id),
          next = index + step;
        if (index < 0 || next < 0 || next >= current.length) return current;
        const result = current.slice();
        result.splice(index, 1);
        result.splice(next, 0, id);
        return result;
      }),
    [],
  );
  const submit = useCallback(
    async (remove: boolean) => {
      setError("");
      setBusy(true);
      try {
        if (
          remove &&
          !(await confirmDialog({
            title: "Delete team?",
            message: "Member profiles stay on this host.",
            confirmLabel: "Delete",
            destructive: true,
          }))
        )
          return;
        if (!remove && color && !/^#[a-f0-9]{6}$/i.test(color))
          throw new Error("Use a six-digit hex color for the team icon.");
        await save(
          edit,
          remove
            ? null
            : {
                ...edit.team,
                name: name.trim(),
                teamPrompt: prompt,
                memberIds: ids,
                avatar: { ...edit.team.avatar, color: color || undefined },
              },
        );
        close();
      } catch (e) {
        setError(toErrorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [close, color, edit, ids, name, prompt, save],
  );
  const saveTeam = useCallback(() => void submit(false), [submit]),
    removeTeam = useCallback(() => void submit(true), [submit]);
  return (
    <View style={styles.pane} testID="team-editor">
      <PageLayout title={edit.isNew ? "New team" : edit.team.name} onBack={cancel}>
        <View style={styles.fields} pointerEvents={busy ? "none" : "auto"}>
          <Field label="Team name">
            <FormTextInput
              testID="team-name"
              initialValue={edit.team.name}
              onChangeText={setName}
              editable={!busy}
            />
          </Field>
          <Field label="Team icon color">
            <View style={styles.palette}>
              {IDENTITY_COLOR_NAMES.map((n) => (
                <Swatch key={n} name={n} value={color} select={chooseColor} />
              ))}
            </View>
            <FormTextInput
              key={colorKey}
              initialValue={color}
              onChangeText={setColor}
              placeholder="Custom color (#RRGGBB)"
              editable={!busy}
            />
          </Field>
          <Field label="Team prompt">
            <FormTextInput
              testID="team-prompt"
              multiline
              initialValue={edit.team.teamPrompt ?? ""}
              onChangeText={setPrompt}
              editable={!busy}
            />
          </Field>
          <SettingsSection title={`Members (${ids.length})`}>
            <Text style={styles.hint}>
              When members share a role, the first match takes priority.
            </Text>
            <SearchField
              value={query}
              onChangeText={setQuery}
              fullWidth
              placeholder="Filter by name or role"
              accessibilityLabel="Filter by name or role"
              clearAccessibilityLabel="Clear member search"
              testID="team-member-search"
            />
            <SettingsCard>
              {ordered.map((profile) => (
                <MemberRow
                  key={profile.id}
                  profile={profile}
                  selected={ids.includes(profile.id)}
                  priority={ids.indexOf(profile.id)}
                  count={ids.length}
                  move={move}
                  toggle={toggle}
                />
              ))}
              {!ordered.length ? (
                <SettingsRow
                  label={profiles.length ? "No matching profiles" : "No profiles yet"}
                  hint={
                    profiles.length ? undefined : "Add a profile in Agent profiles to get started."
                  }
                />
              ) : null}
            </SettingsCard>
          </SettingsSection>
          {!edit.isNew && (
            <SettingsRow label="Delete team" hint="Profiles remain available on this host.">
              <Button variant="destructive" size="sm" disabled={busy} onPress={removeTeam}>
                Delete
              </Button>
            </SettingsRow>
          )}
        </View>
      </PageLayout>
      <View style={[styles.footer, { paddingBottom: bottom + 12 }]}>
        {error ? (
          <Text accessibilityRole="alert" style={settingsStyles.rowError}>
            {error}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <Button variant="outline" disabled={busy} onPress={cancel}>
            Cancel
          </Button>
          <Button disabled={busy || !name.trim() || !ids.length || !dirty} onPress={saveTeam}>
            {edit.isNew ? "Create team" : "Save changes"}
          </Button>
        </View>
      </View>
    </View>
  );
}
export function TeamsPage({
  serverId,
  onRegisterBeforeLeave,
  onBack,
}: {
  serverId: string;
  onRegisterBeforeLeave: Register;
  onBack: () => void;
}) {
  const router = useRouter();
  const { isBelow, onLayout } = useContainerWidthBelow(940);
  const connected = useHostRuntimeIsConnected(serverId);
  const guard = useRef<Guard | null>(null);
  const register = useCallback(
    (next: Guard | null) => {
      guard.current = next;
      onRegisterBeforeLeave(next);
    },
    [onRegisterBeforeLeave],
  );
  const [query, setQuery] = useState("");
  const { config, patchConfig, isLoading } = useDaemonConfig(serverId);
  const [edit, setEdit] = useState<Edit | null>(null);
  const select = useCallback(async (next: Edit) => {
    if (guard.current?.isDirty() && !(await guard.current.confirmDiscard())) return;
    setEdit(next);
  }, []);
  const open = useCallback(
    (team: Team) => {
      if (edit?.team.id !== team.id)
        void select({ team, isNew: false, base: config?.agentTeams?.teams ?? [] });
    },
    [config, edit, select],
  );
  const add = useCallback(
    () =>
      void select({
        team: { id: generateAgentProfileId(), name: "" },
        isNew: true,
        base: config?.agentTeams?.teams ?? [],
      }),
    [config, select],
  );
  const close = useCallback(() => setEdit(null), []);
  const save = useCallback(
    async (editing: Edit, value: Team | null) => {
      if (
        value &&
        editing.base.some(
          (t) => t.id !== value.id && t.name.toLowerCase() === value.name.toLowerCase(),
        )
      )
        throw new Error("A team already uses this name.");
      const replacement = value ? [value] : [];
      const teams = editing.base.flatMap((t) => (t.id === editing.team.id ? replacement : [t]));
      if (editing.isNew && value) teams.push(value);
      if (
        !(await patchConfig({
          expectedTeamRoster: editing.base,
          agentTeams: {
            teams,
          },
        }))
      )
        throw new Error("The host disconnected.");
    },
    [patchConfig],
  );
  const toast = useToast();
  const [restoring, setRestoring] = useState(false);
  const missing = useMemo(
    () => missingStarters(config?.agentProfiles ?? [], config?.agentTeams?.teams ?? []),
    [config],
  );
  const restore = useCallback(async () => {
    if (!config || restoring) return;
    const profiles = config.agentProfiles ?? [];
    const teams = config.agentTeams?.teams ?? [];
    setRestoring(true);
    try {
      if (
        !(await patchConfig({
          expectedProfileRoster: profiles,
          expectedTeamRoster: teams,
          agentProfiles: [...profiles, ...missing.profiles],
          agentTeams: { teams: [...teams, ...missing.teams] },
        }))
      )
        throw new Error("The host disconnected.");
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setRestoring(false);
    }
  }, [config, missing, patchConfig, restoring, toast]);

  const addButton = useMemo(
    () => (
      <Button
        leftIcon={Plus}
        size="sm"
        onPress={add}
        disabled={!config || !connected || !!edit?.isNew}
      >
        New team
      </Button>
    ),
    [add, config, connected, edit?.isNew],
  );
  const profiles = useMemo(
    () => new Map((config?.agentProfiles ?? []).map((profile) => [profile.id, profile])),
    [config],
  );
  const openProfiles = useCallback(async () => {
    if (guard.current?.isDirty() && !(await guard.current.confirmDiscard())) return;
    router.push(buildSettingsHostSectionRoute(serverId, "agent-profiles"));
  }, [router, serverId]);
  const profilesCard = (
    <SettingsSection title="Profiles">
      <SettingsCard>
        <SettingsDetailRow
          label="Agent profiles"
          hint="Edit models, roles and instructions for individual members."
          onPress={openProfiles}
        />
        {missing.teams.length + missing.profiles.length > 0 && (
          <SettingsRow
            label="The Otto Crew"
            hint="Restore missing starter profiles and team membership. Your edits are preserved."
          >
            <Button size="sm" variant="outline" onPress={restore} disabled={restoring || !!edit}>
              Restore missing
            </Button>
          </SettingsRow>
        )}
      </SettingsCard>
    </SettingsSection>
  );
  const teams = config?.agentTeams?.teams ?? [];
  const term = query.trim().toLowerCase();
  const shown = teams.filter((team) =>
    [team.name, ...(team.memberIds ?? []).map((id) => profiles.get(id)?.name)]
      .join(" ")
      .toLowerCase()
      .includes(term),
  );
  return (
    <View style={styles.split} onLayout={onLayout}>
      {!edit || !isBelow ? (
        <View style={styles.pane}>
          <PageLayout
            title="Teams"
            titleTestID="settings-detail-header-title"
            onBack={onBack}
            actions={addButton}
            description="Choose which profiles work together and the order they take on roles."
          >
            {!config ? (
              <SettingsCard>
                <SettingsRow
                  label={isLoading ? "Loading teams…" : "Teams are unavailable on this host"}
                />
              </SettingsCard>
            ) : (
              <View style={styles.roster}>
                {teams.length > 0 ? (
                  <SearchField
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Search teams or members"
                    clearAccessibilityLabel="Clear team search"
                    testID="team-search"
                    fullWidth
                  />
                ) : null}
                <SettingsCard>
                  {shown.map((team) => (
                    <TeamRow
                      key={team.id}
                      team={team}
                      profiles={profiles}
                      edit={open}
                      selected={edit?.team.id === team.id}
                    />
                  ))}
                  {!shown.length ? (
                    <SettingsRow
                      label={teams.length ? "No matching teams" : "No teams yet"}
                      hint={
                        teams.length
                          ? undefined
                          : "Create a team to choose who handles chats and Workflow roles."
                      }
                    />
                  ) : null}
                </SettingsCard>
                {profilesCard}
              </View>
            )}
          </PageLayout>
        </View>
      ) : null}
      {edit ? (
        <View key="editor" style={[styles.editor, !isBelow && styles.divider]}>
          <Editor
            key={edit.team.id}
            edit={edit}
            profiles={config?.agentProfiles ?? []}
            save={save}
            close={close}
            register={register}
          />
        </View>
      ) : null}
    </View>
  );
}
