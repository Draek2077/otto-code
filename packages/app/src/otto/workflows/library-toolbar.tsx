import { useCallback } from "react";
import { View, Text } from "react-native";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { styles } from "./styles";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import Bot from "lucide-react-native/icons/bot";
import FileText from "lucide-react-native/icons/file-text";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Settings2 from "lucide-react-native/icons/settings-2";
import Workflow from "lucide-react-native/icons/workflow";
import Route from "lucide-react-native/icons/route";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { DropdownTrigger } from "@/components/ui/dropdown-trigger";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { FeatureScopeSelect, featureBrowserStyles as browser } from "../ui/feature-browser";

export type LibraryKind = "definition" | "run" | "template";
export type LibraryPanel = "gallery" | "import" | "storage";
export interface ProjectPicker {
  value: string;
  options: { value: string; label: string }[];
  onChange(value: string): void;
}
export const workflowIcons = { ai: Bot, graph: Workflow, template: FileText, run: Route };
const kinds = [
  { value: "definition", label: "AI & graphs" },
  { value: "run", label: "Run history" },
  { value: "template", label: "Prompt templates" },
];

export function LibraryToolbar({
  picker,
  kind,
  onChange,
  back,
  drafts,
  showDrafts,
  panel,
  showPanel,
  ai,
  graph,
  template,
  refresh,
  compact,
}: {
  picker: ProjectPicker | null;
  kind: LibraryKind;
  onChange(kind: LibraryKind): void;
  back?: () => void;
  drafts: boolean;
  showDrafts(): void;
  panel: LibraryPanel | null;
  showPanel(panel: LibraryPanel): void;
  ai(): void;
  graph(): void;
  template(): void;
  refresh(): void;
  compact: boolean;
}) {
  const filter = useCallback(
    (value: string) => {
      if (value === "definition" || value === "template" || value === "run") onChange(value);
    },
    [onChange],
  );
  const storage = useCallback(() => showPanel("storage"), [showPanel]);
  const starters = useCallback(() => showPanel("gallery"), [showPanel]);
  const load = useCallback(() => showPanel("import"), [showPanel]);
  return (
    <View style={browser.toolbar}>
      {back ? (
        <ToolbarButton label="Workflows library" compact={compact} onPress={back}>
          <ArrowLeft size={16} color={browser.meta.color} />
        </ToolbarButton>
      ) : null}
      {picker ? <FeatureScopeSelect label="Project" {...picker} /> : null}
      <FeatureScopeSelect label="Library" value={kind} options={kinds} onChange={filter} />
      <View style={browser.push}>
        <ToolbarButton label="Refresh" compact={compact} onPress={refresh}>
          <RefreshCw size={14} color={browser.meta.color} />
        </ToolbarButton>
        <ToolbarButton
          label="Storage"
          compact={compact}
          selected={panel === "storage"}
          aria-expanded={panel === "storage"}
          onPress={storage}
        >
          <Settings2 size={15} color={browser.meta.color} />
        </ToolbarButton>
        <Button
          variant={drafts ? "secondary" : "ghost"}
          size="sm"
          onPress={showDrafts}
          aria-expanded={drafts}
        >
          Drafts
        </Button>
        <DropdownMenu>
          <DropdownTrigger accessibilityLabel="New" accessibilityRole="button" size="sm">
            New
          </DropdownTrigger>
          <DropdownMenuContent side="bottom" align="end" width={220} sheetTitle="New workflow">
            <DropdownMenuItem onSelect={ai}>New AI Workflow</DropdownMenuItem>
            <DropdownMenuItem onSelect={graph}>New Graph</DropdownMenuItem>
            <DropdownMenuItem onSelect={template}>New template</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={starters}>Starter gallery</DropdownMenuItem>
            <DropdownMenuItem onSelect={load}>Import</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </View>
    </View>
  );
}

const collection = { definition: "Saved workflows", run: "Runs", template: "Templates" };

/** The host returns a page of items and a cursor, never an estimated total. */
function resultLabel(offset: number, count: number, hasNext: boolean) {
  if (!count || (!offset && !hasNext)) return String(count);
  return `${offset + 1}–${offset + count}`;
}
export function LibrarySummary({
  kind,
  offset,
  count,
  hasNext,
  previous,
  next,
}: {
  kind: LibraryKind;
  offset: number;
  count?: number;
  hasNext: boolean;
  previous(): void;
  next(): void;
}) {
  return (
    <View style={styles.paneToolbar} testID="workflow-library-summary">
      <Text style={styles.paneTitle} numberOfLines={1}>
        {collection[kind]}
      </Text>
      {count !== undefined ? (
        <Text style={styles.muted}>{resultLabel(offset, count, hasNext)}</Text>
      ) : null}
      {offset > 0 ? (
        <ToolbarButton label="Previous results" onPress={previous}>
          <ChevronLeft size={15} color={browser.meta.color} />
        </ToolbarButton>
      ) : null}
      {hasNext ? (
        <ToolbarButton label="More results" onPress={next}>
          <ChevronRight size={15} color={browser.meta.color} />
        </ToolbarButton>
      ) : null}
    </View>
  );
}
