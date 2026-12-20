import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { useFileText, type PluginFilePanelParams } from "@getpaseo/plugin/client";
import type { BuiltinFilePanelProps } from "../panels";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { RetainedPanel } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
// OTTO(editor): one editor surface over the built-in panel's buffer and file handle.
import { useWorkspace } from "@getpaseo/plugin/client";
import { resolveEditorReadTarget } from "@/otto/editor/read-target";
import { EditorRenderer } from "@/otto/editor/renderer/view";
import { useOttoEditor } from "@/otto/editor/use-editor";
import { EditorTools } from "@/otto/editor/tools";
import { EditorDocumentTools } from "@/otto/editor/document-tools";
import { EditorLayout } from "@/otto/editor/layout";
import { TerminalEditorGate } from "@/otto/editor/terminal-pane";
import { EditorStatus } from "@/otto/editor/status";
import { EditorMarkdownToolbar } from "@/otto/editor/markdown/toolbar";
import { isMarkdownPath } from "@/otto/editor/markdown/markdown-path";
import { useEditorFileMode, EditorViewControls } from "@/otto/editor/view-controls";
import { EditorSplitPreview } from "@/otto/editor/split-preview";
import type { EditorScrollLink } from "@/otto/editor/scroll-link";
import { useAppSettings } from "@/hooks/use-settings";
import { confirmDialog } from "@/utils/confirm-dialog";
import { formatFileSize } from "@/utils/format-file-size";
import type { Theme } from "@/styles/theme";
import { FilePanelLoading } from "../loading";
import type { FileConflictAlertState } from "./conflict-alert";
import { FileEditorModel, getFileConflictCallout } from "./editor/model";
import { selectSourcePresentation } from "./readonly/presentation";
import { FileSourceView } from "@/otto/editor/viewers/source"; // OTTO(editor)
import { TextFileToolbar, type TextFileView } from "./toolbar";

// CodeMirror and native source rendering consume appearance as props. Subscribe at the
// rendering leaf so theme updates reconfigure it without replacing the editor/model.
const sourceAppearance = (theme: Theme) => ({
  theme: {
    problems: {
      error: theme.colors.statusDanger,
      warning: theme.colors.statusWarning,
      info: theme.colors.accent,
    }, // OTTO(editor)
    colorScheme: theme.colorScheme,
    background: theme.colors.surface0,
    foreground: theme.colors.foreground,
    cursor: theme.colors.terminal.cursor,
    foregroundMuted: theme.colors.foregroundMuted,
    border: theme.colors.border,
    selection: theme.colors.terminal.selectionBackground,
    monoFont: theme.fontFamily.mono,
    codeFontSize: theme.fontSize.code,
    syntax: theme.colors.syntax,
  },
});
const ThemedFileEditorView = withUnistyles(EditorRenderer, sourceAppearance);
const ThemedFileSourceView = withUnistyles(FileSourceView, sourceAppearance);

/** The daemon refuses to write larger files. */
const MAX_EDITABLE_BYTES = 1024 * 1024;

/** A rendered view of the file's text: the panel's Preview, shown instead of its source. */
export interface TextFilePreviewProps {
  text: string;
  scrollLink?: EditorScrollLink; // OTTO(editor)
  params: BuiltinFilePanelProps["params"];
  workspaceId: string;
  host: BuiltinFilePanelProps["host"];
}

type TextFilePanelProps = BuiltinFilePanelProps & {
  /** The panel's Preview; with one, the toolbar switches between Preview and Source. */
  preview?: ComponentType<TextFilePreviewProps>;
};

/**
 * What the Markdown, HTML and Source panels share: a toolbar over the file's Source view and, when
 * the panel passes one, its Preview. Both views show the one read of the file and, while editing, the one editor buffer, so switching
 * between them neither re-reads nor loses edits. Each view stays mounted once shown, so switching
 * back also returns to where it was scrolled. The exception is the HTML Preview on iOS: iOS
 * replaces the WebView of a hidden view, so the page loads again from the top. Edits files up to 1 MiB, shows larger files read-only, and refuses files above the display budget before reading.
 */
export function TextFilePanel(props: TextFilePanelProps) {
  const size = props.file.size;
  const presentation = selectSourcePresentation({ size });
  if (presentation === "unsupported") return <TooLargeTextFile size={size} />;
  if (size <= MAX_EDITABLE_BYTES) return <OpenedTextFile {...props} />; // OTTO(editor)
  return <ReadonlyTextFile {...props} presentation={presentation} />;
}

/**
 * The view a panel with a preview shows. It opens on Preview, and on Source for a line target;
 * each later line target switches to Source again.
 */
function useTextFileView(
  params: PluginFilePanelParams,
  revision: number,
): [TextFileView, (view: TextFileView) => void] {
  const lineTarget = params.lineStart ? revision : null;
  const [view, setView] = useState<TextFileView>(lineTarget === null ? "preview" : "source");
  const [shownLineTarget, setShownLineTarget] = useState(lineTarget);
  if (lineTarget !== null && lineTarget !== shownLineTarget) {
    setShownLineTarget(lineTarget);
    setView("source");
  }
  return [view, setView];
}

function TooLargeTextFile({ size }: { size: number }) {
  const { t } = useTranslation();
  return (
    <View style={styles.centerState} testID="file-source-too-large">
      <Text style={styles.mutedText}>{t("panels.file.tooLargeToDisplay")}</Text>
      <Text style={styles.mutedText}>{formatFileSize(size)}</Text>
    </View>
  );
}

function ReadonlyTextFile({
  file,
  params,
  revision,
  workspaceId,
  host,
  preview: Preview,
  presentation,
}: TextFilePanelProps & { presentation: "highlighted" | "plain" }) {
  const text = useFileText(file);
  const { t } = useTranslation();
  const [view, setView] = useTextFileView(params, revision);
  const sourceLocation = useMemo(
    () => ({ path: params.path, lineStart: params.lineStart, lineEnd: params.lineEnd }),
    [params.lineEnd, params.lineStart, params.path],
  );
  if (text.status === "loading") return <FilePanelLoading />;
  if (text.status === "error") {
    return (
      <View style={styles.centerState}>
        <Text style={styles.errorText}>{text.error.message || t("panels.file.failedToLoad")}</Text>
      </View>
    );
  }
  const showPreview = Preview !== undefined && view === "preview";
  return (
    <View style={styles.container}>
      <TextFileToolbar
        size={file.size}
        lineCount={text.text.split("\n").length}
        view={Preview ? view : undefined}
        onViewChange={Preview ? setView : undefined}
      />
      {Preview ? (
        <RetainedPreview
          active={showPreview}
          preview={Preview}
          text={text.text}
          params={params}
          workspaceId={workspaceId}
          host={host}
        />
      ) : null}
      <RetainedView active={!showPreview}>
        <ThemedFileSourceView
          content={text.text}
          filename={params.path}
          location={sourceLocation}
          navigationRevision={revision}
          presentation={presentation}
        />
      </RetainedView>
    </View>
  );
}

// OTTO(editor): capture editor mode before opening a buffer. Switching from a PTY mounts a fresh read.
function OpenedTextFile(props: TextFilePanelProps) {
  const workspaceRoot = useWorkspace(props.workspaceId, (workspace) => workspace.directory) ?? "";
  const target = resolveEditorReadTarget({ path: props.params.path, workspaceRoot });
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration((value) => value + 1), []);
  const root = target?.cwd ?? workspaceRoot;
  return (
    <TerminalEditorGate
      serverId={props.host.id}
      root={root}
      file={props.params.path}
      line={props.params.lineStart ?? null}
      preview={Boolean(props.preview)}
      refresh={refresh}
    >
      <EditableTextFile key={generation} {...props} root={root} workspaceRoot={workspaceRoot} />
    </TerminalEditorGate>
  );
}

function EditableTextFile({
  root,
  workspaceRoot,
  file,
  tab,
  params,
  revision,
  workspaceId,
  host,
  preview: Preview,
}: TextFilePanelProps & { root: string; workspaceRoot: string }) {
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const [model] = useState(() => new FileEditorModel({ file }));
  // OTTO(editor): line navigation reveals Source once per navigation, then the user can switch freely.
  const fileView = useEditorFileMode(params.path, Boolean(Preview), false);
  const [revealed, setRevealed] = useState<number | null>(null);
  const reveal = Boolean(params.lineStart) && revision !== revealed;
  const { setMode } = fileView;
  useEffect(() => {
    if (!reveal) return;
    setMode("editor");
    setRevealed(revision);
  }, [reveal, revision, setMode]);
  const mode = reveal ? "editor" : fileView.mode;
  const showSource = mode !== "preview";
  const otto = useOttoEditor({
    serverId: host.id,
    root,
    workspaceRoot,
    file: params.path,
    model,
    active: showSource,
  });
  useEffect(() => otto.surface.setSplit(mode === "split"), [otto.surface, mode]);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [vimMode, setVimMode] = useState<string | null>(settings.vimKeybindings ? "NORMAL" : null);
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);

  useEffect(() => {
    model.open();
    return () => model.dispose({ flush: true });
  }, [model]);
  useEffect(() => {
    tab.setModified(snapshot.modified);
  }, [snapshot.modified, tab]);

  const handleReload = useCallback(() => {
    if (!snapshot.modified) {
      void model.reload();
      return;
    }
    void (async () => {
      const confirmed = await confirmDialog({
        title: t("panels.file.editor.reloadTitle"),
        message: t("panels.file.editor.reloadMessage"),
        confirmLabel: t("panels.file.editor.reload"),
        destructive: true,
      });
      if (confirmed) void model.reload();
    })();
  }, [model, snapshot.modified, t]);
  const handleOverwrite = useCallback(() => void model.overwrite(), [model]);
  const handleRetry = useCallback(() => void model.reload(), [model]);
  const editorLocation = useMemo(
    () => ({ path: params.path, lineStart: params.lineStart, lineEnd: params.lineEnd }),
    [params.lineEnd, params.lineStart, params.path],
  );

  // OTTO(editor): retain the same source and preview across splits. Cursor movement
  // changes the status line independently of the document and preview content.
  const footer = useMemo(
    () => (
      <EditorStatus
        snapshot={snapshot}
        size={file.size}
        surface={otto.surface}
        filename={params.path}
        cursor={cursor}
        vimMode={vimMode}
      />
    ),
    [cursor, file.size, otto.surface, params.path, snapshot, vimMode],
  );
  const actions = useMemo(
    () =>
      showSource ? (
        <EditorTools surface={otto.surface} available={otto.available} state={otto.state} />
      ) : (
        <EditorDocumentTools surface={otto.surface} />
      ),
    [showSource, otto.surface, otto.available, otto.state],
  );
  const modeControl = useMemo(
    () => (Preview ? <EditorViewControls mode={mode} onChange={setMode} /> : undefined),
    [Preview, mode, setMode],
  );
  const source = useMemo(
    () => (
      <EditorLayout surface={otto.surface} footer={footer}>
        <SourceEditor
          code={otto.code}
          model={model}
          filename={params.path}
          location={editorLocation}
          navigationRevision={revision}
          vimEnabled={settings.vimKeybindings}
          onCursorChange={setCursor}
          onVimModeChange={setVimMode}
        />
      </EditorLayout>
    ),
    [
      editorLocation,
      footer,
      model,
      otto.code,
      otto.surface,
      params.path,
      revision,
      settings.vimKeybindings,
    ],
  );
  const preview = useMemo(
    () =>
      Preview ? (
        <RetainedPreview
          active={mode !== "editor"}
          preview={Preview}
          text={snapshot.content}
          params={params}
          workspaceId={workspaceId}
          host={host}
          scrollLink={otto.surface.scroll}
        />
      ) : null,
    [Preview, host, mode, otto.surface.scroll, params, snapshot.content, workspaceId],
  );

  if (snapshot.status === "loading") return <FilePanelLoading />;
  if (snapshot.status === "failed") {
    return (
      <View style={styles.centerState}>
        <Text style={styles.errorText}>{snapshot.error ?? t("panels.file.failedToLoad")}</Text>
        <Button variant="outline" onPress={handleRetry}>
          {t("common.actions.retry")}
        </Button>
      </View>
    );
  }

  const callout = getFileConflictCallout(snapshot);
  let conflict: FileConflictAlertState | null = null;
  if (callout?.kind === "deleted") conflict = { kind: "deleted" };
  else if (callout) {
    conflict = {
      kind: "changed",
      canOverwrite: callout.canOverwrite,
      onReload: handleReload,
      onOverwrite: handleOverwrite,
    };
  }
  return (
    <View style={styles.container}>
      <TextFileToolbar
        size={file.size}
        lineCount={showSource ? 0 : snapshot.content.split(/\r\n|\r|\n/u).length}
        editorStatus={snapshot.status}
        showMetadata={!showSource}
        conflict={conflict}
        actions={actions}
        modeControl={modeControl}
      />
      {showSource && isMarkdownPath(params.path) ? (
        <EditorMarkdownToolbar surface={otto.surface} />
      ) : null}
      <EditorSplitPreview mode={mode} source={source} preview={preview} />
    </View>
  );
}

/**
 * A view of the panel that stays mounted, hidden, while the other view shows, so switching back
 * returns to the same scroll offset. It mounts the first time it shows.
 */
function RetainedView({ active, children }: { active: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(active);
  if (active && !shown) setShown(true);
  if (!shown) return null;
  return (
    <RetainedPanel active={active} style={styles.view}>
      {children}
    </RetainedPanel>
  );
}

/**
 * The Preview, retained like the Source. While hidden it keeps the text it last showed, so
 * editing in Source does not render the hidden Preview on every change.
 */
function RetainedPreview({
  scrollLink, // OTTO(editor)
  active,
  preview: Preview,
  text,
  params,
  workspaceId,
  host,
}: TextFilePreviewProps & { active: boolean; preview: ComponentType<TextFilePreviewProps> }) {
  const [shownText, setShownText] = useState(text);
  if (active && shownText !== text) setShownText(text);
  const previewText = active ? text : shownText;
  const preview = useMemo(
    () => (
      <Preview
        scrollLink={scrollLink}
        text={previewText}
        params={params}
        workspaceId={workspaceId}
        host={host}
      />
    ),
    [Preview, previewText, params, workspaceId, host, scrollLink],
  );
  return <RetainedView active={active}>{preview}</RetainedView>;
}

/** The editor over the panel's buffer. Each mount shows Loading until the editor shows the text. */
function SourceEditor(props: Omit<ComponentProps<typeof ThemedFileEditorView>, "onReady">) {
  const [ready, setReady] = useState(false);
  const handleReady = useCallback(() => setReady(true), []);
  return (
    <View style={styles.editor}>
      <ThemedFileEditorView {...props} onReady={handleReady} />
      {ready ? null : <FilePanelLoading />}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  view: { minHeight: 0 },
  editor: { flex: 1, minHeight: 0 },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  mutedText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
