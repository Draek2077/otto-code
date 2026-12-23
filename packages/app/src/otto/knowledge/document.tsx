import { useCallback, useEffect, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import Pencil from "lucide-react-native/icons/pencil";
import ListChecks from "lucide-react-native/icons/list-checks";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { LoadingState } from "@/components/ui/loading-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { KnowledgeIcon } from "./chrome";
import { useFetchQuery } from "@/data/query";
import { useRpc } from "@getpaseo/plugin/client";
import {
  readKnowledgePage,
  readKnowledgeRoot,
  type KnowledgeRecord,
  type KnowledgeScope,
  type KnowledgeRefinementTarget,
} from "@getpaseo/plugin/otto/project-knowledge";
import { SettingsRow } from "@/components/settings";
import { SettingsExpander } from "@/otto/plugin-settings-ui";
import { Alert } from "@/components/ui/alert";
import { MarkdownRenderer } from "@/components/markdown/renderer";
import type { EditorSeed } from "./editor-model";
import { KnowledgeReviewSignals } from "./review-signals";
import { useKnowledgeArticleReview } from "./review";
import { KnowledgeViewsButton } from "../architectural-views/knowledge-button"; // OTTO(architectural-views): source-scoped presentation only.

export type KnowledgeSelection =
  | { type: "page"; kind: KnowledgeRecord["kind"]; id: string }
  | { type: "root"; slug: NonNullable<EditorSeed["root"]>["slug"] };
function PageActions({ page, onEdit }: { page: KnowledgeRecord; onEdit(seed: EditorSeed): void }) {
  const truth = useCallback(() => onEdit({ page, action: "truth" }), [page, onEdit]);
  const describe = useCallback(() => onEdit({ page, action: "describe" }), [page, onEdit]);
  const evidence = useCallback(() => onEdit({ page, action: "evidence" }), [page, onEdit]);
  const review = useCallback(() => onEdit({ page, action: "review" }), [page, onEdit]);
  const delivery = useCallback(() => onEdit({ page, action: "delivery" }), [page, onEdit]);
  const reference = useCallback(() => onEdit({ page, action: "reference" }), [page, onEdit]);
  const purge = useCallback(() => onEdit({ page, action: "purge" }), [page, onEdit]);
  return (
    <>
      <ToolbarButton label="Edit truth" onPress={truth}>
        <KnowledgeIcon icon={Pencil} />
      </ToolbarButton>
      <ToolbarButton label="Review status" onPress={review}>
        <KnowledgeIcon icon={ListChecks} />
      </ToolbarButton>
      <DropdownMenu>
        <ToolbarButton label="More entry actions" kind="menu">
          <KnowledgeIcon icon={Ellipsis} />
        </ToolbarButton>
        <DropdownMenuContent side="bottom" align="end" width={230} sheetTitle="Entry actions">
          <DropdownMenuItem onSelect={describe}>Title and tags</DropdownMenuItem>
          <DropdownMenuItem onSelect={evidence}>Append evidence</DropdownMenuItem>
          {page.kind === "project" ? (
            <DropdownMenuItem onSelect={delivery}>Delivery</DropdownMenuItem>
          ) : null}
          {page.kind === "reference" ? (
            <DropdownMenuItem onSelect={reference}>Evaluate reference</DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={purge} destructive>
            Permanently delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

// Roots usually begin with their own Markdown heading. Leave that heading and
// all character offsets untouched when the text enters a source-backed review.
function DocumentTitle({ title, body }: { title: string; body: string }) {
  const heading = /^#\s+(.+?)\s*$/u.exec(body.trimStart().split("\n", 1)[0]);
  if (heading?.[1]?.toLowerCase() === title.toLowerCase()) return null;
  return (
    <Text accessibilityRole="header" selectable style={s.title}>
      {title}
    </Text>
  );
}

function FileFooter({ name }: { name: string }) {
  return (
    <View style={s.footer} testID="knowledge-document-footer">
      <Text style={s.metadata} selectable numberOfLines={1} ellipsizeMode="middle">
        {name}.md
      </Text>
    </View>
  );
}

function PageArticle({
  page,
  scope,
  onEdit,
  active,
}: {
  page: KnowledgeRecord;
  scope: KnowledgeScope;
  onEdit(seed: EditorSeed): void;
  active: boolean;
}) {
  const status = { proposed: "Draft", confirmed: "Confirmed", superseded: "History" }[page.status];
  const timeline = `\`\`\`yaml\n${page.timeline}\n\`\`\``;
  const target = useMemo<KnowledgeRefinementTarget>(
    () => ({ type: "page", kind: page.kind, id: page.id, revision: page.revision }),
    [page.kind, page.id, page.revision],
  );
  const viewSelection = useMemo(
    () => ({ type: "page" as const, kind: page.kind, id: page.id }),
    [page.kind, page.id],
  );
  const review = useKnowledgeArticleReview({ scope, target, body: page.statement, active });
  return (
    <>
      <View style={s.toolbar} testID="knowledge-document-toolbar">
        <View style={s.metaGroup}>
          <StatusBadge
            label={status}
            size="xs"
            variant={page.status === "confirmed" ? "success" : "muted"}
          />
          <Text style={s.metadata} numberOfLines={1}>
            {page.kind}
          </Text>
        </View>
        <View style={s.tools}>
          <KnowledgeViewsButton scope={scope} selection={viewSelection} />
          {review.action}
          <PageActions page={page} onEdit={onEdit} />
        </View>
      </View>
      <ScrollView
        key={page.id}
        style={s.canvas}
        contentContainerStyle={s.article}
        keyboardShouldPersistTaps="handled"
        testID="knowledge-article"
      >
        <DocumentTitle title={page.title} body={page.statement} />
        {review.content}
        <View style={s.details}>
          {page.tags.length ? (
            <Text style={s.metadata} selectable>
              {page.tags.join(", ")}
            </Text>
          ) : null}
          {page.deliveryStatus ? (
            <SettingsRow
              label={`Delivery: ${page.deliveryStatus}`}
              hint={
                page.progress
                  ? `${page.progress.completed}/${page.progress.total} ${page.progress.unit} (${page.progress.percentage}%)`
                  : undefined
              }
            />
          ) : null}
          {page.referenceDisposition ? (
            <SettingsRow
              label={`Evaluation: ${page.referenceDisposition}`}
              hint={page.sourceUrl ?? undefined}
            />
          ) : null}
          <SettingsExpander label="Review signals">
            <KnowledgeReviewSignals scope={scope} page={page} active={active} />
          </SettingsExpander>
          <SettingsExpander label="History">
            <MarkdownRenderer text={timeline} />
          </SettingsExpander>
        </View>
      </ScrollView>
      <FileFooter name={page.id} />
    </>
  );
}
function RootArticle({
  selection,
  body,
  revision,
  onEdit,
  scope,
  active,
}: {
  selection: Extract<KnowledgeSelection, { type: "root" }>;
  body: string;
  revision: string | null;
  onEdit(seed: EditorSeed): void;
  scope: KnowledgeScope;
  active: boolean;
}) {
  const edit = useCallback(
    () => onEdit({ root: { slug: selection.slug, body, revision } }),
    [selection.slug, body, revision, onEdit],
  );
  const target = useMemo<KnowledgeRefinementTarget | null>(
    () => (revision ? { type: "root", slug: selection.slug, revision } : null),
    [selection.slug, revision],
  );
  const review = useKnowledgeArticleReview({ scope, target, body, active });
  const title = selection.slug[0].toUpperCase() + selection.slug.slice(1);
  return (
    <>
      <View style={s.toolbar} testID="knowledge-document-toolbar">
        <Text style={s.metadata}>Project map</Text>
        <View style={s.tools}>
          <KnowledgeViewsButton scope={scope} selection={selection} />
          {review.action}
          <ToolbarButton label="Edit root" onPress={edit}>
            <KnowledgeIcon icon={Pencil} />
          </ToolbarButton>
        </View>
      </View>
      <ScrollView
        key={selection.slug}
        style={s.canvas}
        contentContainerStyle={s.article}
        keyboardShouldPersistTaps="handled"
        testID="knowledge-article"
      >
        <DocumentTitle title={title} body={body} />
        {review.content}
      </ScrollView>
      <FileFooter name={selection.slug} />
    </>
  );
}
export function KnowledgeDocument({
  scope,
  selection,
  active,
  onEdit,
  onMissing,
}: {
  scope: KnowledgeScope;
  selection: KnowledgeSelection;
  active: boolean;
  onEdit(seed: EditorSeed): void;
  onMissing(): void;
}) {
  const readPage = useRpc(readKnowledgePage);
  const readRoot = useRpc(readKnowledgeRoot);
  const query = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 1000,
    queryKey: [
      "ottoKnowledge",
      scope.hostId,
      scope.target.kind,
      scope.target.id,
      "document",
      selection,
    ],
    enabled: active,
    retry: false,
    queryFn: async () => {
      if (selection.type === "page") {
        const result = await readPage({ scope, kind: selection.kind, id: selection.id });
        if (!result.ok && result.error.code === "not_found") return { type: "missing" as const };
        if (!result.ok) throw new Error(result.error.message);
        return { type: "page" as const, page: result.value };
      }
      const result = await readRoot({ scope, slug: selection.slug });
      if (!result.ok) throw new Error(result.error.message);
      return { type: "root" as const, root: result.value };
    },
  });
  useEffect(() => {
    if (query.data?.type === "missing") onMissing();
  }, [query.data, onMissing]);
  if (query.data?.type === "missing")
    return <SettingsRow label="This page was removed. Returning to the catalog." />;
  if (query.error) return <Alert variant="error" description={query.error.message} />;
  if (!query.data) return <LoadingState accessibilityLabel="Loading Knowledge" />;
  if (query.data.type === "page")
    return <PageArticle page={query.data.page} scope={scope} onEdit={onEdit} active={active} />;
  if (selection.type !== "root") return null;
  return (
    <RootArticle
      selection={selection}
      body={query.data.root?.body ?? ""}
      revision={query.data.root?.revision ?? null}
      scope={scope}
      active={active}
      onEdit={onEdit}
    />
  );
}

const s = StyleSheet.create((theme) => ({
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    minHeight: 36,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  metaGroup: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexShrink: 1 },
  tools: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: theme.spacing[1],
    marginLeft: "auto",
    maxWidth: "100%",
  },
  metadata: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, flexShrink: 1 },
  canvas: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
  article: {
    width: "100%",
    alignSelf: "center",
    maxWidth: 840,
    padding: theme.spacing[4],
    gap: theme.spacing[3],
    paddingBottom: theme.spacing[8],
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize["3xl"],
    fontWeight: theme.fontWeight.semibold,
    paddingBottom: theme.spacing[2],
    borderBottomWidth: 2,
    borderColor: theme.colors.border,
  },
  details: {
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    paddingTop: theme.spacing[3],
    gap: theme.spacing[2],
    marginTop: theme.spacing[3],
  },
  footer: {
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: theme.spacing[2],
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
}));
