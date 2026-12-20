import { useCallback, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { relocateProject } from "@getpaseo/plugin/otto/workspace-git";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { pickDirectory } from "@/desktop/pick-directory";
import { useIsLocalDaemon } from "@/hooks/use-is-local-daemon";
import type { HostBadgeModel } from "@/hosts/appearance";
import type { WorkspaceStructureHostPlacement } from "@/projects/workspace-structure";
import { useHostFeature } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "@/runtime/host-runtime";
import {
  useSessionStore,
  type ProjectDescriptor,
  type WorkspaceDescriptor,
} from "@/stores/session-store";

interface Target {
  serverId: string;
  projectId?: string;
  hostLabel?: string;
}

export function SidebarProjectRecovery({
  hosts,
  badges,
}: {
  hosts: readonly WorkspaceStructureHostPlacement[];
  badges: ReadonlyMap<string, HostBadgeModel>;
}) {
  return hosts
    .filter((host) => host.projectOffline)
    .map(({ serverId, projectId }) => (
      <WorkspaceProjectRecovery
        key={JSON.stringify([serverId, projectId])}
        serverId={serverId}
        projectId={projectId}
        hostLabel={hosts.length > 1 ? badges.get(serverId)?.label || serverId : undefined}
      />
    ));
}

export function WorkspaceProjectRecovery({ serverId, projectId, hostLabel }: Target) {
  const offline = useSessionStore((state) => {
    const project = projectId ? state.sessions[serverId]?.projects.get(projectId) : null;
    return project?.projectOffline ? project : null;
  });
  if (!offline) return null;
  return (
    <RecoveryAction
      key={JSON.stringify([serverId, projectId, offline.projectRootPath])}
      serverId={serverId}
      project={offline}
      hostLabel={hostLabel}
    />
  );
}

export function ActiveWorkspaceRecovery({
  serverId,
  workspace,
}: {
  serverId: string;
  workspace: WorkspaceDescriptor | null;
}) {
  return (
    <WorkspaceProjectRecovery serverId={serverId} projectId={workspace?.projectId ?? undefined} />
  );
}
interface Scope {
  serverId: string;
  project: ProjectDescriptor;
}
function RecoveryAction({ serverId, project, hostLabel }: Scope & { hostLabel?: string }) {
  const online = useHostRuntimeIsConnected(serverId);
  // COMPAT(ottoProjectRecovery): added in v0.10.0, remove after 2027-06-16.
  const supported = useHostFeature(serverId, "ottoProjectRecovery");
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);
  // A cached folder status must never replace the host connection UI.
  if (!online || !supported) return null;
  return (
    <View style={styles.notice}>
      {hostLabel ? (
        <Text style={styles.hint} numberOfLines={1}>
          {hostLabel}
        </Text>
      ) : null}
      <Button
        size="xs"
        variant="outline"
        onPress={show}
        accessibilityLabel={`Offline · Reconnect project ${project.projectDisplayName} on ${hostLabel ?? serverId}`}
      >
        Offline · Reconnect…
      </Button>
      {open ? <RecoverySheet serverId={serverId} project={project} close={hide} /> : null}
    </View>
  );
}

function RecoverySheet({ serverId, project, close }: Scope & { close(): void }) {
  const client = useHostRuntimeClient(serverId);
  const local = useIsLocalDaemon(serverId);
  const input = useRef<EditingTextInputHandle>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState(project.projectRootPath);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState("");
  const header = useMemo(
    () => ({ title: "Reconnect project", subtitle: project.projectDisplayName }),
    [project.projectDisplayName],
  );
  const dismiss = useCallback(() => {
    if (!locked.current) close();
  }, [close]);
  const edit = useCallback((value: string) => {
    setPath(value);
    setError("");
  }, []);
  const browse = useCallback(async () => {
    if (!local || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const selected = await pickDirectory();
      if (selected) {
        input.current?.replaceText(selected);
        edit(selected);
      }
    } catch {
      setError("Unable to browse for a folder. Enter its full path.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, [local, edit]);
  const check = useCallback(async () => {
    try {
      await getHostRuntimeStore().refreshWorkspaceDirectory({ serverId });
    } catch {
      setError("Could not refresh project status. Check the host connection.");
    }
  }, [serverId]);
  const submit = useCallback(async () => {
    if (!client || locked.current || outcome || !path.trim()) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const result = relocateProject.output.parse(
        await client.invokePluginRpc("otto-workspace-git", relocateProject.name, {
          hostId: serverId,
          projectId: project.projectId,
          expectedRootPath: project.projectRootPath,
          rootPath: path,
        }),
      );
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (result.value.projectId !== project.projectId) throw new Error("Unexpected project");
      setOutcome("Project reconnected. Waiting for updated folder details.");
    } catch {
      setOutcome(
        "The host did not confirm the change. Check the project status before trying again.",
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
    // Only refresh the replica. Never repeat a relocation after an uncertain reply.
    await check();
  }, [client, outcome, path, project, serverId, check]);
  return (
    <AdaptiveModalSheet visible header={header} onClose={dismiss} testID="project-recovery">
      <View style={styles.content}>
        <Text selectable style={styles.hint}>
          Current folder on {serverId}
          {"\n"}
          {project.projectRootPath}
        </Text>
        <Text style={styles.hint}>
          A temporary outage normally clears when the folder returns. If the project stays offline,
          confirm its original folder or choose the same project’s new base folder. Stop running
          chats first. Reconnecting closes idle sessions and keeps existing workspaces and chats. No
          files move.
        </Text>
        {outcome ? (
          <Alert variant="info" description={outcome} />
        ) : (
          <Field label="Base folder">
            <FormTextInput
              ref={input}
              accessibilityLabel="Base folder"
              autoCapitalize="none"
              autoCorrect={false}
              initialValue={project.projectRootPath}
              onChangeText={edit}
              editable={!busy}
              maxLength={4096}
            />
          </Field>
        )}
        {error ? <Alert variant="error" description={error} /> : null}
        <View style={styles.actions}>
          <Button size="sm" variant="ghost" disabled={busy} onPress={dismiss}>
            {outcome ? "Close" : "Cancel"}
          </Button>
          {!outcome && local ? (
            <Button size="sm" variant="outline" disabled={busy} onPress={browse}>
              Browse…
            </Button>
          ) : null}
          {outcome ? (
            <Button size="sm" onPress={check}>
              Check status
            </Button>
          ) : (
            <Button size="sm" onPress={submit} disabled={!client || busy || !path.trim()}>
              Reconnect project
            </Button>
          )}
        </View>
      </View>
    </AdaptiveModalSheet>
  );
}
const styles = StyleSheet.create((theme) => ({
  notice: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    alignItems: "flex-start",
  },
  actions: {
    flexDirection: "row",
    gap: theme.spacing[2],
    flexWrap: "wrap",
    justifyContent: "flex-end",
  },
  content: { gap: theme.spacing[3] },
  hint: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
}));
