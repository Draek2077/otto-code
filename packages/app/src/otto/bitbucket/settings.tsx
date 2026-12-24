import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  readBitbucketConnections,
  writeBitbucketConnections,
  type BitbucketConnections,
} from "@getpaseo/plugin/otto/bitbucket-connections";
import {
  SettingsCard,
  SettingsDetailRow,
  SettingsRow,
  SettingsSection,
  SettingsInput,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { confirmDialog } from "@/utils/confirm-dialog";
import { openBitbucketConnectionForm, type BitbucketConnectionForm } from "./connection-form";
import { BitbucketRepositories } from "./repositories";
import { BitbucketActions } from "./actions";

function AccountRow({
  account,
  model,
}: {
  account: BitbucketConnections["connections"][number];
  model: BitbucketConnectionForm;
}) {
  const edit = useCallback(() => model.begin(account.id), [model, account.id]);
  const remove = useCallback(() => model.confirmRemove(account.id), [model, account.id]);
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  return (
    <SettingsRow label={account.label} hint={account.email ?? account.account}>
      <BitbucketActions>
        <Button variant="outline" size="sm" disabled={state.busy || state.blocked} onPress={edit}>
          Edit
        </Button>
        <Button variant="outline" size="sm" disabled={state.busy || state.blocked} onPress={remove}>
          Remove
        </Button>
      </BitbucketActions>
    </SettingsRow>
  );
}
function Editor({ model }: { model: BitbucketConnectionForm }) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const label = useCallback((value: string) => model.edit({ label: value }), [model]);
  const email = useCallback((value: string) => model.edit({ email: value }), [model]);
  const replacement = useCallback((value: string) => model.edit({ replacement: value }), [model]);
  const replace = useCallback((value: boolean) => model.edit({ replace: value }), [model]);
  const select = useCallback((value: boolean) => model.edit({ select: value }), [model]);
  return (
    <SettingsCard>
      <SettingsInput
        label="Connection name"
        initialValue={state.draft.label}
        onChangeText={label}
        disabled={state.busy}
      />
      <SettingsInput
        label="Atlassian email"
        initialValue={state.draft.email}
        onChangeText={email}
        disabled={state.busy}
      />
      {state.draft.id ? (
        <SettingsSwitch
          label="Replace API token"
          value={state.draft.replace}
          onValueChange={replace}
          disabled={state.busy}
        />
      ) : null}
      {state.draft.replace ? (
        <SettingsInput
          label="API token"
          initialValue=""
          onChangeText={replacement}
          secureTextEntry
          disabled={state.busy}
        />
      ) : null}
      <SettingsSwitch
        label="Use as host default"
        value={state.draft.select}
        onValueChange={select}
        disabled={state.busy}
      />
      <BitbucketActions row>
        <Button size="sm" variant="outline" onPress={model.cancel} disabled={state.busy}>
          Cancel
        </Button>
        <Button size="sm" onPress={model.save} disabled={state.busy || state.blocked}>
          {state.busy ? "Saving…" : "Save connection"}
        </Button>
      </BitbucketActions>
    </SettingsCard>
  );
}
function ConnectionForm({
  hostId,
  initial,
  active,
}: {
  hostId: string;
  initial: BitbucketConnections;
  active: boolean;
}) {
  const read = useRpc(readBitbucketConnections),
    write = useRpc(writeBitbucketConnections);
  const [model] = useState(() =>
    openBitbucketConnectionForm(hostId, initial, write, async () => {
      const result = await read({
        hostId,
        ...(initial.projectId ? { projectId: initial.projectId } : {}),
      });
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    }),
  );
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  useEffect(() => {
    model.setActive(active);
  }, [model, active]);
  useEffect(() => () => model.close(), [model]);
  const add = useCallback(() => model.begin(), [model]);
  const router = useRouter();
  const manage = useCallback(() => {
    router.push(buildPluginSettingsRoute(hostId, "otto-integrations", "bitbucket"));
  }, [hostId, router]);
  const refreshProject = useCallback(() => model.reload(async () => true), [model]);
  const choose = useCallback(
    (value: string) => {
      model.choose(value);
      void model.saveSelection();
    },
    [model],
  );
  const reload = useCallback(
    () =>
      model.reload(() =>
        confirmDialog({
          title: "Reload Git connections?",
          message: "Discard local connection edits and load the host's saved settings?",
          confirmLabel: "Discard and reload",
        }),
      ),
    [model],
  );
  const options = useMemo(() => {
    const values = [
      { value: "", label: initial.projectId ? "Use host default" : "Use shared Atlassian account" },
      ...state.origin.connections.map((connection) => ({
        value: connection.id,
        label: connection.label,
      })),
    ];
    if (state.selection && !values.some((value) => value.value === state.selection))
      values.push({ value: state.selection, label: "Unavailable saved connection" });
    return values;
  }, [initial.projectId, state.origin.connections, state.selection]);
  const accountActions = useMemo(
    () => (
      <BitbucketActions>
        <Button size="sm" variant="outline" onPress={reload} disabled={state.busy}>
          Reload
        </Button>
        {!state.editing ? (
          <Button size="sm" variant="outline" onPress={add} disabled={state.busy || state.blocked}>
            Add connection
          </Button>
        ) : null}
      </BitbucketActions>
    ),
    [reload, add, state.busy, state.blocked, state.editing],
  );
  if (initial.projectId) {
    const canChoose = options.length > 1;
    return (
      <SettingsSection title="Bitbucket" testID="bitbucket-project-settings">
        <SettingsCard>
          {canChoose ? (
            <SettingsSelect
              label="Project connection"
              value={state.selection}
              options={options}
              onValueChange={choose}
              disabled={state.busy || state.blocked}
            />
          ) : null}
          {state.error ? (
            <SettingsRow label="Connection" error={state.error}>
              <Button variant="outline" size="sm" onPress={refreshProject} disabled={state.busy}>
                Reload
              </Button>
            </SettingsRow>
          ) : null}
          <SettingsDetailRow
            label="Manage connections"
            hint={
              canChoose
                ? undefined
                : "This project uses the host default. Add a connection in Workspaces to choose a different account."
            }
            onPress={manage}
            disabled={state.busy}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }
  return (
    <>
      <SettingsSection
        title="Accounts"
        info="API accounts stay on this host. Git continues to use its own SSH keys and credential helper."
        trailing={accountActions}
      >
        {state.error ? <Alert variant="error" description={state.error} /> : null}
        {state.message ? <Alert variant="info" description={state.message} /> : null}
        <SettingsCard>
          <SettingsSelect
            label="Default connection"
            value={state.selection}
            options={options}
            onValueChange={choose}
            disabled={state.busy || state.blocked}
          />
          {state.origin.connections.map((account) => (
            <AccountRow key={account.id} account={account} model={model} />
          ))}
        </SettingsCard>
        {state.removeId ? (
          <SettingsCard>
            <SettingsRow
              label={`Remove ${state.origin.connections.find((account) => account.id === state.removeId)?.label ?? "this connection"}?`}
              hint="Projects using it remain disconnected until you explicitly choose an account."
            >
              <BitbucketActions>
                <Button size="sm" variant="outline" onPress={model.cancel} disabled={state.busy}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onPress={model.remove}
                  disabled={state.busy || state.blocked}
                >
                  Remove
                </Button>
              </BitbucketActions>
            </SettingsRow>
          </SettingsCard>
        ) : null}
      </SettingsSection>
      {state.editing ? (
        <SettingsSection title={state.draft.id ? "Edit connection" : "Add connection"}>
          <Editor key={state.generation} model={model} />
        </SettingsSection>
      ) : null}
      <BitbucketRepositories hostId={hostId} revision={state.origin.revision} active={active} />
    </>
  );
}
export function BitbucketConnectionSettings({
  hostId,
  projectId,
  active,
}: {
  hostId: string;
  projectId?: string;
  active: boolean;
}) {
  const read = useRpc(readBitbucketConnections);
  const [loaded, setLoaded] = useState<BitbucketConnections | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    if (!active || loaded) return;
    let current = true;
    void read({ hostId, ...(projectId ? { projectId } : {}) })
      .then((result) => {
        if (current) {
          if (result.ok) setLoaded(result.value);
          else setError(result.error.message);
        }
        return null;
      })
      .catch(() => {
        if (current) setError("The host could not read Bitbucket connections.");
      });
    return () => {
      current = false;
    };
  }, [hostId, projectId, read, loaded, active, attempt]);
  if (loaded) return <ConnectionForm hostId={hostId} initial={loaded} active={active} />;
  return (
    <SettingsSection title="Bitbucket">
      <SettingsCard>
        <SettingsRow label={error ? "Connections" : "Loading connections…"} error={error || null}>
          {error ? (
            <Button size="sm" variant="outline" onPress={retry}>
              Retry
            </Button>
          ) : null}
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}
export function BitbucketHostSettings(props: PluginSurfaceProps) {
  return (
    <View>
      <BitbucketConnectionSettings
        key={props.host.id}
        hostId={props.host.id}
        active={props.active !== false}
      />
    </View>
  );
}
