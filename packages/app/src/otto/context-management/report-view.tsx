import React, { useCallback, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { featureBrowserStyles } from "../ui/feature-browser";
import type { ContextReport } from "@getpaseo/plugin/otto/context-management";
import { SettingsRow, SettingsSection } from "@/components/settings";
import { Alert } from "@/components/ui/alert";
import { styles } from "./styles";
import { Button } from "@/components/ui/button";
import type { ContextEdgeEditState } from "./edge-edit";
import type { ContextSourceSelection } from "./selection";
import { SegmentedControl } from "@/components/ui/segmented-control";
import Bot from "lucide-react-native/icons/bot";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Settings2 from "lucide-react-native/icons/settings-2";
import type { ContextCategory } from "@getpaseo/plugin/otto/context-management";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressRow } from "@/components/ui/press-row";
import { ContextPicker } from "./scope-picker";
import { ContextHealthSettings } from "./health-settings";
export function ContextControls(props: {
  profileSelector?: ReactNode;
  agentId: string;
  windowTokens: string;
  options: { value: string; label: string }[];
  windows: { value: string; label: string }[];
  busy: boolean;
  fetching: boolean;
  chooseAgent(value: string): void;
  chooseWindow(value: string): void;
  refresh(): Promise<void>;
  active: boolean;
}) {
  const [expanded, toggle] = useState(false);
  const change = useCallback(() => toggle((last) => !last), []);
  const disclosure = useMemo(() => ({ expanded }), [expanded]);
  const tokens = Number(props.windowTokens);
  const windowLabel = tokens === 1000000 ? "1M" : tokens.toLocaleString();
  const displayLabel = tokens === 200000 ? "200K" : windowLabel;
  return (
    <View style={styles.controlGroup}>
      <View style={styles.actions}>
        <ContextPicker
          label="Window for budget estimate"
          value={props.windowTokens}
          options={props.windows}
          display={displayLabel}
          onChange={props.chooseWindow}
          disabled={props.busy}
        />
        {props.profileSelector}
        <View style={styles.iconGroup}>
          <ToolbarButton
            label="Refresh context"
            onPress={props.refresh}
            disabled={props.fetching || props.busy}
          >
            <RefreshCw size={15} color={styles.caption.color} />
          </ToolbarButton>
          <ToolbarButton
            label="Inspection options"
            onPress={change}
            selected={expanded}
            accessibilityState={disclosure}
          >
            <Settings2 size={15} color={styles.caption.color} />
          </ToolbarButton>
        </View>
      </View>
      {expanded || props.agentId ? (
        <View style={styles.options}>
          <ContextPicker
            label="Inspect"
            value={props.agentId}
            options={props.options}
            onChange={props.chooseAgent}
            disabled={props.busy}
          />
          {expanded ? <ContextHealthSettings active={props.active} /> : null}
        </View>
      ) : null}
    </View>
  );
}
export function ContextWriteFeedback({ state }: { state: ContextEdgeEditState }) {
  if (!state.busy && !state.error && !state.saved) return null;
  return (
    <View style={styles.writeStatus} testID="context-write-feedback">
      {state.busy ? <SettingsRow label="Reviewing or applying the context change..." /> : null}
      {state.error ? <Alert variant="error" description={state.error} /> : null}
      {state.saved ? (
        <Alert
          variant="info"
          description="Review the operation's file outcomes and current context. Existing chats may retain their earlier instructions. Refresh context before another change."
        />
      ) : null}
    </View>
  );
}
export function ContextDetail({
  compact,
  selection,
  onBack,
  preview,
  error,
  fetching,
  editor,
  onViewChange,
  compaction,
  refresh,
  refreshing,
}: {
  compaction: { disabled: boolean; open(): void };
  refresh(): void;
  refreshing: boolean;
  compact: boolean;
  selection: ContextSourceSelection | null;
  onBack(): void;
  preview: { label: string; text: string } | undefined;
  error: Error | null;
  fetching: boolean;
  editor: ReactNode;
  onViewChange(view: "source" | "preview"): void;
}) {
  const view = selection?.view ?? (selection?.findingId ? "source" : "preview");
  const choices = useMemo(
    () => [
      { value: "preview" as const, label: "Prompt preview" },
      { value: "source" as const, label: "Current source" },
    ],
    [],
  );
  return (
    <>
      {compact && selection ? (
        <View style={featureBrowserStyles.toolbar}>
          <Button variant="ghost" size="sm" onPress={onBack}>
            Back to context
          </Button>
          <View style={styles.iconGroup}>
            <ToolbarButton label="Refresh context" onPress={refresh} disabled={refreshing}>
              <RefreshCw size={15} color={styles.caption.color} />
            </ToolbarButton>
            {selection.nodeId ? (
              <ToolbarButton
                label="Compact with AI"
                onPress={compaction.open}
                disabled={compaction.disabled}
              >
                <Bot size={16} color={styles.caption.color} />
              </ToolbarButton>
            ) : null}
          </View>
        </View>
      ) : null}
      {editor ? (
        <View style={featureBrowserStyles.toolbar}>
          <SegmentedControl
            options={choices}
            value={view}
            onValueChange={onViewChange}
            size="sm"
            testID="context-detail-tabs"
          />
        </View>
      ) : null}
      {editor && view === "source" ? (
        editor
      ) : (
        <ScrollView
          style={styles.page}
          contentContainerStyle={styles.readingBody}
          testID="context-preview-scroll"
        >
          <ContextPreviewPane
            preview={preview}
            error={error}
            fetching={fetching}
            selected={Boolean(selection)}
          />
        </ScrollView>
      )}
    </>
  );
}
export function ContextReadStatus({
  notice,
  agentError,
  error,
  loading,
}: {
  notice: string;
  agentError: Error | null;
  error: Error | null;
  loading: boolean;
}) {
  return (
    <>
      {notice ? <Alert variant="info" description={notice} /> : null}
      {agentError ? <Alert variant="error" description={agentError.message} /> : null}
      {error ? <Alert variant="error" description={error.message} /> : null}
      {loading ? <SettingsRow label="Reading context from the owning host..." /> : null}
    </>
  );
}
const categoryNames: Record<ContextCategory, string> = {
  context_files: "Instruction files",
  memory_index: "Memory index",
  skills_roster: "Skills roster",
  mcp_tools: "Tool schemas",
  otto_injected: "Other Otto input",
  system_prompt: "Remaining system text",
};
function Meter({
  row,
  windowTokens,
  selected,
  select,
  disabled,
}: {
  row: ContextReport["categories"][number];
  windowTokens: number;
  selected: boolean;
  select(value: ContextSourceSelection): void;
  disabled: boolean;
}) {
  const inspect = useCallback(
    () => select({ category: row.category, nodeId: null }),
    [select, row.category],
  );
  const amount = row.estimatedTokens;
  const label = categoryNames[row.category];
  const available = row.visibility !== "not_visible" && amount !== null;
  const width = amount === null ? 0 : Math.min(100, (100 * amount) / windowTokens);
  const fill = useMemo(
    () => [styles.fill, { width: (width + "%") as `${number}%`, minWidth: width > 0 ? 2 : 0 }],
    [width],
  );
  const accessibilityState = useMemo(
    () => ({ selected, disabled: disabled || !available }),
    [disabled, available, selected],
  );
  const value = available ? amount.toLocaleString() : "Unknown";
  return (
    <PressRow
      style={[styles.meter, selected && styles.selected]}
      contentStyle={styles.meterContent}
      highlightStyle={styles.selected}
      onPress={inspect}
      accessibilityRole="button"
      accessibilityLabel={label + ", " + value}
      accessibilityHint={row.explanation}
      disabled={disabled || !available}
      accessibilityState={accessibilityState}
      testID={"context-category-" + row.category}
    >
      <View style={styles.measureRow}>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <Text style={styles.caption}>{value}</Text>
      </View>
      {available ? (
        <View style={styles.track}>
          <View style={fill} />
        </View>
      ) : null}
    </PressRow>
  );
}
function contextOrigin(report: ContextReport, convention: boolean) {
  if (report.preparedRequest)
    return "Last prepared request · " + report.preparedRequest.phase + " · " + report.capturedAt;
  if (convention)
    return "Estimated from provider conventions. Installed versions and permissions can change the actual input.";
  if (report.agentId) return "Prepared request unavailable. This is a partial inspection.";
  return "Current instructions. No model was called.";
}
export function ContextSummary({
  report,
  selection,
  onSelect,
  disabled,
}: {
  report: ContextReport;
  selection: ContextSourceSelection | null;
  onSelect(value: ContextSourceSelection): void;
  disabled: boolean;
}) {
  const convention = report.categories.some((row) => row.visibility === "convention");
  const title = convention ? "Estimated fixed context" : "Fixed context";
  const opaque = report.categories.filter((row) => row.visibility === "not_visible");
  const visible = report.categories.filter((row) => row.visibility !== "not_visible");
  const details = contextOrigin(report, convention);
  return (
    <View style={styles.summary}>
      {report.instructionState === "blocked" ? (
        <Alert
          variant="error"
          description="Required instructions could not be read. Requests are blocked until the issues are resolved."
        />
      ) : null}
      <View style={styles.stats}>
        <Text style={styles.heading}>{title}</Text>
        <View style={styles.measureRow}>
          <Text
            style={[
              styles.total,
              report.severity === "critical" && styles.critical,
              report.severity === "warn" && styles.warn,
            ]}
          >
            {report.fixedTokens.toLocaleString()}
            <Text style={styles.caption}> tokens</Text>
          </Text>
          <Text style={styles.label}>{report.sharePercent}% of window</Text>
        </View>
        <Text style={styles.caption}>
          {report.workingRoom.toLocaleString()} tokens left before chat history and hidden input.
        </Text>
      </View>
      {visible.map((row) => (
        <Meter
          key={row.category}
          row={row}
          selected={selection?.category === row.category}
          windowTokens={report.windowTokens}
          select={onSelect}
          disabled={disabled}
        />
      ))}
      <Text style={styles.caption}>{details}</Text>
      {opaque.length ? (
        <Text style={styles.caption}>
          Unknown · {opaque.map((row) => categoryNames[row.category]).join(", ")}
        </Text>
      ) : null}
    </View>
  );
}
export function ContextPreviewPane({
  preview,
  error,
  fetching,
  selected,
}: {
  preview: { label: string; text: string } | undefined;
  error: Error | null;
  fetching: boolean;
  selected: boolean;
}) {
  return (
    <View style={styles.preview}>
      <SettingsSection title={preview?.label ?? "Inspect a source"}>
        {error ? <Alert variant="error" description={error.message} /> : null}
        {fetching ? <SettingsRow label="Reading selected context..." /> : null}
        {preview && !error ? (
          <Text selectable style={styles.code} testID="context-source-preview">
            {preview.text || "No text is available in this category."}
          </Text>
        ) : null}
        {!selected ? (
          <SettingsRow label="Choose a source or a visible category to inspect its prompt text." />
        ) : null}
      </SettingsSection>
    </View>
  );
}
