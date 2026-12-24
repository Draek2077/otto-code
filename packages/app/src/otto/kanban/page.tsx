import { useCallback, useMemo, useState } from "react";
import { View, Text } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import Folder from "lucide-react-native/icons/folder";
import Kanban from "lucide-react-native/icons/kanban";
import Plus from "lucide-react-native/icons/plus";
import Link from "lucide-react-native/icons/link";
import Refresh from "lucide-react-native/icons/refresh-cw";
import Settings from "lucide-react-native/icons/settings";
import type { KanbanPageProps, KanbanScope } from "@getpaseo/plugin/client/otto-kanban";
import { Button } from "@/components/ui/button";
import { ExternalLink } from "@/components/ui/external-link";
import { ToolbarButton, ToolbarControls } from "@/components/ui/pane-content-toolbar";
import { Alert } from "@/components/ui/alert";
import { LoadingState } from "@/components/ui/loading-state";
import {
  FeatureEmptyState,
  FeatureScopeSelect,
  featureBrowserStyles as browser,
} from "../ui/feature-browser";
import { KanbanBoard } from "./board";

export function KanbanFailure({ error, retry }: { error: string; retry?(): void }) {
  return (
    <FeatureEmptyState icon={Kanban} title="Kanban unavailable" description={error}>
      {retry ? (
        <Button onPress={retry} size="sm" variant="outline">
          Retry
        </Button>
      ) : null}
    </FeatureEmptyState>
  );
}

function ProjectPicker({ scope }: { scope: KanbanScope }) {
  const options = useMemo(
    () => [
      { label: "Choose a project", value: "" },
      ...scope.projects.map((project) => ({
        label: project.projectDisplayName,
        value: project.projectId,
      })),
    ],
    [scope.projects],
  );
  return (
    <FeatureScopeSelect
      label="Project"
      value={scope.projectId ?? ""}
      options={options}
      onChange={scope.onSelectProject}
    />
  );
}

function BoardActions({
  board,
  compact,
  loading,
  onCreate,
  onLink,
  onSettings,
  onRefresh,
  onBack,
  unconfigured,
}: KanbanPageProps) {
  const color = browser.meta.color;
  return (
    <ToolbarControls>
      {onBack ? (
        <Button variant="outline" size="sm" onPress={onBack}>
          Back to board
        </Button>
      ) : null}
      {onCreate ? (
        <ToolbarButton label="Create card" compact={compact} onPress={onCreate}>
          <Plus color={color} size={16} />
        </ToolbarButton>
      ) : null}
      {onLink ? (
        <ToolbarButton
          label={board?.provider === "jira" ? "Link backlog issue" : "Link issue or pull request"}
          compact={compact}
          onPress={onLink}
        >
          <Link color={color} size={15} />
        </ToolbarButton>
      ) : null}
      {onRefresh && !unconfigured ? (
        <ToolbarButton label="Refresh" compact={compact} onPress={onRefresh} disabled={loading}>
          <Refresh color={color} size={15} />
        </ToolbarButton>
      ) : null}
      {onSettings && !unconfigured ? (
        <ToolbarButton label="Project Settings" compact={compact} onPress={onSettings}>
          <Settings color={color} size={16} />
        </ToolbarButton>
      ) : null}
    </ToolbarControls>
  );
}

function BoardBody({
  scope,
  board,
  compact,
  error,
  unconfigured,
  loading,
  onSettings,
  selection,
  children,
}: KanbanPageProps) {
  if (children) return children;
  if (error)
    return <FeatureEmptyState icon={Kanban} title="Board unavailable" description={error} />;
  if (board && selection) return <KanbanBoard board={board} compact={compact} {...selection} />;
  if (loading) return <LoadingState accessibilityLabel="Loading board" />;
  if (unconfigured) {
    const project = scope.projects.find((item) => item.projectId === scope.projectId);
    return (
      <FeatureEmptyState
        icon={Kanban}
        title="Set up Kanban"
        description={`No board is configured for ${project?.projectDisplayName ?? "this project"}.`}
      >
        {onSettings ? (
          <Button size="sm" onPress={onSettings}>
            Project Settings
          </Button>
        ) : null}
      </FeatureEmptyState>
    );
  }
  if (!scope.projects.length)
    return (
      <FeatureEmptyState
        icon={Folder}
        title="No projects"
        description="Add a project to this host to get started."
      />
    );
  return (
    <FeatureEmptyState
      icon={Folder}
      title="Choose a project"
      description="Select a project to view its Kanban board."
    />
  );
}

export function KanbanPage(props: KanbanPageProps) {
  const { board, scope, pollingFailed, saved } = props;
  const [linkError, setLinkError] = useState(false);
  const onError = useCallback(() => setLinkError(true), []);
  return (
    <View style={browser.fill}>
      <View style={browser.toolbar} testID="kanban-toolbar">
        <ProjectPicker scope={scope} />
        {board ? (
          <View style={styles.title}>
            <Text numberOfLines={1} style={[browser.rowLabel, styles.boardName]}>
              {board.title}
            </Text>
            {board.url ? (
              <ExternalLink
                href={board.url}
                accessibilityLabel="Open board in provider"
                label={board.provider === "jira" ? "Jira" : "GitHub"}
                onError={onError}
              />
            ) : null}
          </View>
        ) : null}
        {props.onRefresh ? (
          <View style={browser.push}>
            <BoardActions {...props} />
          </View>
        ) : null}
      </View>
      {scope.error ? (
        <View style={browser.toolbar}>
          <Text style={browser.meta}>{scope.error}</Text>
          {scope.retry ? (
            <Button variant="outline" size="sm" onPress={scope.retry}>
              Retry
            </Button>
          ) : null}
        </View>
      ) : null}
      {pollingFailed ? (
        <Alert
          variant="error"
          description="Board polling paused. Refresh to reconnect to automatic board updates."
        />
      ) : null}
      {linkError ? (
        <Alert variant="error" description="The provider link could not be opened." />
      ) : null}
      {saved ? <Alert variant="info" description="Board action applied" /> : null}
      <BoardBody {...props} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  boardName: { flexShrink: 1, minWidth: 0 },
  title: {
    flexDirection: "row",
    flexShrink: 1,
    alignItems: "center",
    gap: theme.spacing[2],
    maxWidth: "100%",
  },
}));
