import type { ContextEdgeEdit, ContextEdgeEditState } from "./edge-edit";
import React, { useCallback, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { IndependentContextTree } from "./layout";
import FileText from "lucide-react-native/icons/file-text";
import Link from "lucide-react-native/icons/link";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { PressRow } from "@/components/ui/press-row";
import Bot from "lucide-react-native/icons/bot";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { FeatureListRow } from "../ui/feature-browser";
import { useRpc } from "@getpaseo/plugin/client";
import {
  changeContextEdge,
  type ContextReport,
  type ContextSelection,
} from "@getpaseo/plugin/otto/context-management";
import SlidersHorizontal from "lucide-react-native/icons/sliders-horizontal";
import { Alert } from "@/components/ui/alert";
import { confirmDialog } from "@/utils/confirm-dialog";
import { styles } from "./styles";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ContextIssues } from "./issues";
import { useContextEditOrigin } from "./use-edit-origin";
import type { ContextSourceSelection } from "./selection";

interface TreeProps {
  report: ContextReport;
  scope: ContextSelection;
  active: boolean;
  writeModel: ContextEdgeEdit;
  writeState: ContextEdgeEditState;
  onSelect(value: ContextSourceSelection): void;
  onChanged(): void;
}
function EdgeRow({
  edge,
  onSelect,
  selectedId,
  report,
  scope,
  active,
  onChanged,
  writeModel,
  writeState,
}: { edge: ContextReport["edges"][number]; selectedId?: string | null } & TreeProps) {
  const mutate = useRpc(changeContextEdge);
  const captureOrigin = useContextEditOrigin(active);
  const change = useCallback(
    () =>
      writeModel.change(
        () =>
          confirmDialog({
            title:
              edge.kind === "import" ? "Make this source link-only?" : "Always load this source?",
            message:
              "This changes one dependency in the owning workspace's instruction file. Other imports may still load the same target. Existing provider sessions may retain earlier context; the graph never rewrites conversation history.",
            confirmLabel: "Change load mode",
          }),
        async () => {
          const result = await mutate({
            ...scope,
            revision: report.revision,
            edgeId: edge.id,
            mode: edge.kind === "import" ? "reference" : "import",
          });
          if (!result.ok) return { ok: false as const, message: result.error.message };
          return { ok: true as const };
        },
        onChanged,
        captureOrigin(),
        edge.id,
      ),
    [captureOrigin, edge.id, edge.kind, writeModel, mutate, onChanged, report.revision, scope],
  );
  const select = useCallback(() => {
    if (edge.to) onSelect({ nodeId: edge.to, category: null });
  }, [edge.to, onSelect]);
  const mode = edge.kind === "import" ? "Always load" : "Link only";
  return (
    <View>
      <View style={styles.dependency}>
        <View style={styles.flex}>
          <FeatureListRow
            icon={edge.kind === "import" ? FileText : Link}
            label={edge.target}
            accessibilityLabel={"Inspect dependency " + edge.target + ", " + mode}
            meta={mode}
            selected={Boolean(edge.to) && selectedId === edge.to}
            disabled={!edge.to || writeState.busy}
            onPress={select}
          />
        </View>
        {edge.editable !== false && edge.to ? (
          <ToolbarButton
            label={"Change load mode for " + edge.target}
            onPress={change}
            disabled={!active || writeState.busy || writeState.blocked}
          >
            <SlidersHorizontal size={14} color={styles.caption.color} />
          </ToolbarButton>
        ) : null}
      </View>
      {writeState.operationId === edge.id && writeState.error ? (
        <Alert variant="error" description={writeState.error} />
      ) : null}
      {writeState.operationId === edge.id && writeState.saved ? (
        <Alert
          variant="info"
          description="Saved for future instruction reads. A captured request and conversation history remain unchanged."
        />
      ) : null}
    </View>
  );
}
function SourceRow({
  node,
  report,
  scope,
  active,
  onSelect,
  selectedId,
  onChanged,
  writeModel,
  writeState,
}: { node: ContextReport["nodes"][number]; selectedId?: string | null } & TreeProps) {
  const dependencies = node.editable ? report.edges.filter((edge) => edge.from === node.id) : [];
  const [expanded, setExpanded] = useState(false);
  const toggle = useCallback(() => setExpanded((current) => !current), []);
  const disclosure = useMemo(() => ({ expanded }), [expanded]);
  const group = dependencies.length > 5;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const select = useCallback(
    () => onSelect({ nodeId: node.id, category: null }),
    [node.id, onSelect],
  );
  return (
    <View testID={`context-source-${node.id}`}>
      <FeatureListRow
        icon={node.costClass === "referenced" ? Link : FileText}
        selected={selectedId === node.id}
        label={node.label}
        accessibilityLabel={"Inspect source " + node.label}
        meta={
          node.costClass === "referenced"
            ? "Link only"
            : node.estimatedTokens.toLocaleString() + " tokens"
        }
        onPress={select}
        disabled={writeState.busy}
      />
      {group ? (
        <PressRow
          accessibilityRole="button"
          accessibilityLabel={"Dependencies of " + node.label}
          accessibilityState={disclosure}
          onPress={toggle}
          contentStyle={styles.dependencyGroup}
          disabled={writeState.busy}
          highlightStyle={styles.selected}
        >
          <Chevron size={14} color={styles.caption.color} />
          <Text style={styles.caption}>Dependencies ({dependencies.length})</Text>
        </PressRow>
      ) : null}
      {(!group || expanded) &&
        dependencies.map((edge) => (
          <EdgeRow
            key={edge.id}
            edge={edge}
            selectedId={selectedId}
            onSelect={onSelect}
            report={report}
            scope={scope}
            active={active}
            onChanged={onChanged}
            writeModel={writeModel}
            writeState={writeState}
          />
        ))}
    </View>
  );
}
function SourceList({ children }: { children: ReactNode }) {
  const independent = React.useContext(IndependentContextTree);
  if (independent === null) return children;
  return (
    <ScrollView
      scrollEnabled={independent}
      style={independent ? styles.page : styles.readingSummary}
      contentContainerStyle={independent ? styles.readingTreeContent : undefined}
      testID={independent ? "context-source-list" : undefined}
    >
      {children}
    </ScrollView>
  );
}
export function ContextTree(
  props: TreeProps & {
    view: string;
    onViewChange(view: string): void;
    selectedId?: string | null;
    memory?: ReactNode;
    compaction?: { disabled: boolean; open(): void };
  },
) {
  const { onSelect, report } = props;
  // A file referenced from a top-level source has its own selectable dependency row.
  // Keep imports with their own dependencies in the main list to avoid hiding subtrees.
  const roots = useMemo(() => {
    const owners = new Set(
      report.nodes.filter((n) => n.editable && n.costClass !== "referenced").map((n) => n.id),
    );
    const linked = new Set(report.edges.filter((e) => owners.has(e.from)).map((e) => e.to));
    const parents = new Set(report.edges.map((e) => e.from));
    return report.nodes.filter(
      (n) => n.costClass !== "referenced" || !linked.has(n.id) || parents.has(n.id),
    );
  }, [report]);
  const { view, onViewChange: setView } = props;
  const options = useMemo(() => {
    const disabled = props.writeState.busy;
    const tabs = [{ value: "context", label: "Context", disabled }];
    if (props.memory) tabs.push({ value: "memory", label: "Memory", disabled });
    tabs.push({ value: "issues", label: "Issues", disabled });
    return tabs;
  }, [props.memory, props.writeState.busy]);
  const selectIssue = useCallback(
    (value: ContextSourceSelection) => {
      setView("context");
      onSelect(value);
    },
    [onSelect, setView],
  );
  return (
    <>
      <View style={styles.tabRow}>
        <View style={styles.flex}>
          <SegmentedControl
            options={options}
            value={view}
            onValueChange={setView}
            size="sm"
            testID="context-view-tabs"
          />
        </View>
        {props.compaction ? (
          <ToolbarButton
            label="Compact with AI"
            onPress={props.compaction.open}
            disabled={props.compaction.disabled}
          >
            <Bot size={16} color={styles.caption.color} />
          </ToolbarButton>
        ) : null}
      </View>
      <SourceList>
        {view === "context" ? (
          <View style={styles.sources}>
            {props.report.nodes.length ? (
              roots.map((node) => <SourceRow key={node.id} node={node} {...props} />)
            ) : (
              <Text style={styles.caption}>
                No instruction sources are visible for this selection.
              </Text>
            )}
            {[...new Set(props.report.findings)].map((finding) => (
              <Alert key={finding} variant="warning" description={finding} />
            ))}
          </View>
        ) : null}
        {view === "memory" ? props.memory : null}
        <ContextIssues {...props} visible={view === "issues"} onSelect={selectIssue} />
      </SourceList>
    </>
  );
}
