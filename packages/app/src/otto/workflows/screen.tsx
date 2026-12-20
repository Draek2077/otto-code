import { useState, useCallback, useMemo, useContext, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { z } from "zod";
import {
  usePaseo,
  type PluginScreenProps,
  type PluginWorkspacePanelProps,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  WorkflowRef,
  WorkflowAuthoredDocument as Authored,
  DEFAULT_WORKFLOW_LIMITS,
  workflowRefKey,
  type WorkflowScope,
  type WorkflowSummary,
  type WorkflowEntry,
  type WorkflowAuthoredDocument,
  type PromptTemplate,
  type WorkflowKind,
} from "@getpaseo/plugin/otto/workflows";
import { SettingsSelect } from "@/components/settings";
import { FeatureScopeSelect } from "../ui/feature-browser";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { useFetchQuery } from "@/data/query";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useWorkflowApi, WorkflowApiProvider } from "./api";
import { workflowQueryRoot, useWorkflowObservation } from "./data";
import { WorkflowEditor } from "./editor";
import { draftFor, workflowDraftKey } from "./draft-store";
import type { WorkflowDraft } from "./draft";
import { WorkflowDraftSurface, WorkflowDraftList } from "./draft-surface";
import { workflowDirectorySelection } from "./directory-selection";
import { WorkflowRun } from "./run";
import { WorkflowLaunch } from "./launch";
import { WorkflowImport } from "./import";
import { WorkflowProjectStorage } from "./settings";
import { Recovery } from "./recovery";
import { STARTER_GRAPHS } from "./starter-graphs";
import { STARTER_TEMPLATES } from "./starter-prompt-templates";
import { styles } from "./styles";
type Navigation = PluginSurfaceProps["navigation"];
type Selection =
  | { kind: "retained"; model: WorkflowDraft }
  | { kind: "entry"; ref: WorkflowRef }
  | { kind: "draft"; document: WorkflowAuthoredDocument; key: string }
  | null;
type LibraryKind = "definition" | "run" | "template";
const kinds: { value: LibraryKind; label: string }[] = [
  { value: "definition", label: "AI and Graph definitions" },
  { value: "run", label: "Run history" },
  { value: "template", label: "Prompt templates" },
];
function libraryKind(kind: WorkflowKind): LibraryKind {
  return kind === "ai" || kind === "graph" ? "definition" : kind;
}
function selectionPrompt(kind: LibraryKind, hasItems: boolean) {
  if (kind !== "run")
    return "Select a saved Workflow, or create an AI Workflow, Graph or prompt template.";
  return hasItems
    ? "Select a run to inspect its status and results."
    : "Runs appear here when a Workflow starts.";
}
function newDocument(kind: "ai" | "graph" | "template"): WorkflowAuthoredDocument {
  const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    now = new Date().toISOString();
  if (kind === "ai") {
    const seat = { provider: "" };
    return {
      kind,
      value: {
        format: "otto.workflow.ai",
        formatVersion: 1,
        id,
        title: "New AI Workflow",
        prompt: "",
        seats: { conductor: { ...seat }, worker: { ...seat }, judge: { ...seat } },
        limits: { ...DEFAULT_WORKFLOW_LIMITS },
        autopilot: false,
        createdAt: now,
        updatedAt: now,
      },
    };
  }
  if (kind === "graph")
    return {
      kind,
      value: {
        format: "otto.workflow.graph",
        formatVersion: 1,
        id,
        name: "New Graph Workflow",
        nodes: [
          { id: "root", kind: "orchestrator", title: "Conductor", position: { x: 40, y: 160 } },
        ],
        edges: [],
        inputs: [],
        createdAt: now,
        updatedAt: now,
      },
    };
  return {
    kind,
    value: {
      id,
      name: "New prompt template",
      content: "",
      variables: [],
      createdAt: now,
      updatedAt: now,
    },
  };
}
function LibraryRow({
  item,
  select,
  selected,
}: {
  item: WorkflowSummary;
  select(ref: WorkflowRef): void;
  selected: boolean;
}) {
  const open = useCallback(() => select(item.ref), [select, item.ref]);
  return (
    <View style={styles.card}>
      <Button variant={selected ? "secondary" : "ghost"} onPress={open}>
        {item.title}
      </Button>
      <Text numberOfLines={2} style={styles.muted}>
        {item.description}
      </Text>
      <Text style={styles.muted}>
        {[item.ref.kind, item.status, item.ref.location].filter(Boolean).join(" · ")}
      </Text>
      {item.error ? <Text style={styles.muted}>{item.error}</Text> : null}
    </View>
  );
}
const galleryDocuments: WorkflowAuthoredDocument[] = [
  ...STARTER_GRAPHS.map((value) => ({ kind: "graph" as const, value })),
  ...STARTER_TEMPLATES.map((value) => ({ kind: "template" as const, value })),
];
function Gallery({ copy }: { copy(document: WorkflowAuthoredDocument): void }) {
  return (
    <View style={styles.content}>
      <Text style={styles.title}>Starter gallery</Text>
      {galleryDocuments.map((document) => (
        <GalleryItem key={document.value.id} document={document} copy={copy} />
      ))}
    </View>
  );
}
function GalleryItem({
  document,
  copy,
}: {
  document: WorkflowAuthoredDocument;
  copy(document: WorkflowAuthoredDocument): void;
}) {
  const open = useCallback(() => {
    const value = structuredClone(document);
    value.value.id = `${value.value.id}-${Date.now().toString(36)}`;
    delete value.value.builtIn;
    delete value.value.workflowStorage;
    copy(value);
  }, [document, copy]);
  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        {document.kind === "ai" ? document.value.title : document.value.name}
      </Text>
      <Text style={styles.muted}>{document.value.description ?? ""}</Text>
      <Button onPress={open} variant="outline">
        Copy into a local draft
      </Button>
    </View>
  );
}
function SavedDetail({
  reference,
  owner,
  active,
  templates,
  saved,
  run,
  copy,
  navigation,
}: {
  reference: WorkflowRef;
  owner: object;
  active: boolean;
  templates: PromptTemplate[];
  saved(entry: WorkflowEntry): void;
  run(entry: WorkflowEntry): void;
  copy(document: WorkflowAuthoredDocument): void;
  navigation: Navigation;
}) {
  const api = useWorkflowApi();
  const query = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 1000,
    queryKey: [...workflowQueryRoot(reference.scope), "document", reference],
    enabled: active && reference.kind !== "run",
    retry: false,
    queryFn: () => api.read(reference),
  });
  if (reference.kind === "run")
    return (
      <WorkflowRun reference={reference} active={active} navigation={navigation} changed={saved} />
    );
  if (!query.data)
    return (
      <View style={styles.content}>
        {query.error ? (
          <Alert variant="error" description={query.error.message} />
        ) : (
          <Text style={styles.muted}>Loading Workflow document...</Text>
        )}
        <Recovery reference={reference} active={active} changed={saved} />
      </View>
    );
  return (
    <DocumentEditor
      key={workflowRefKey(reference)}
      document={Authored.parse(query.data.document)}
      origin={query.data}
      owner={owner}
      scope={reference.scope}
      active={active}
      templates={templates}
      saved={saved}
      run={run}
      copy={copy}
    />
  );
}
function DocumentEditor({
  document,
  origin,
  owner,
  scope,
  ...props
}: {
  document: WorkflowAuthoredDocument;
  origin: WorkflowEntry | null;
  owner: object;
  scope: WorkflowScope;
  active: boolean;
  templates: PromptTemplate[];
  saved(entry: WorkflowEntry): void;
  run(entry: WorkflowEntry): void;
  copy(document: WorkflowAuthoredDocument): void;
}) {
  const surface = useContext(WorkflowDraftSurface);
  const [draft] = useState(() => {
    try {
      return { model: draftFor(owner, scope, surface, document, origin), error: "" };
    } catch (error) {
      return {
        model: null,
        error: error instanceof Error ? error.message : "Draft could not be opened.",
      };
    }
  });
  return draft.model ? (
    <WorkflowEditor model={draft.model} {...props} />
  ) : (
    <Alert variant="error" description={draft.error} />
  );
}
function useTemplates(scope: WorkflowScope, active: boolean) {
  const api = useWorkflowApi();
  return useFetchQuery({
    dataShape: "value",
    staleTimeMs: 5000,
    queryKey: [...workflowQueryRoot(scope), "templates"],
    enabled: active,
    retry: false,
    queryFn: async () => {
      const page = await api.list({ scope, kind: "template", includeLegacy: true });
      const docs = await Promise.all(
        page.items
          .filter((item) => item.status !== "unreadable")
          .map(async (item) => (await api.read(item.ref)).document),
      );
      return docs.flatMap((doc) => (doc.kind === "template" ? [doc.value] : []));
    },
  });
}
function WorkflowLibrary({
  scope,
  workspaceId,
  workspaces,
  active,
  navigation,
  initial,
}: {
  scope: WorkflowScope;
  workspaceId: string;
  workspaces: { value: string; label: string }[];
  active: boolean;
  navigation: Navigation;
  initial?: WorkflowRef;
}) {
  const owner = usePaseo(),
    api = useWorkflowApi(),
    compact = useIsCompactFormFactor(),
    refresh = useWorkflowObservation(scope, active);
  const [kind, setKind] = useState<LibraryKind>(initial ? libraryKind(initial.kind) : "definition"),
    [offset, setOffset] = useState(0),
    [selection, setSelection] = useState<Selection>(
      initial ? { kind: "entry", ref: initial } : null,
    ),
    [launch, setLaunch] = useState<WorkflowEntry | null>(null),
    [importing, setImporting] = useState(false),
    [gallery, setGallery] = useState(false),
    [storage, setStorage] = useState(false),
    [drafts, setDrafts] = useState(false);
  const surface = workspaceId ? `workspace:${workspaceId}` : "library";
  const showDrafts = useCallback(() => setDrafts((value) => !value), []);
  const discarded = useCallback(
    (model: WorkflowDraft, key: string) => {
      setSelection((current) => {
        if (!current) return null;
        if (current.kind === "retained") return current.model === model ? null : current;
        const source = current.kind === "entry" ? current.ref : current.document;
        return workflowDraftKey(scope, surface, source) === key ? null : current;
      });
    },
    [scope, surface],
  );
  // Navigation changes the visible detail. Drafts remain owned by the surface's draft store.
  const showLibrary = useCallback(
    (target: LibraryKind, item: Selection) => {
      if (target === kind && !item) return;
      if (target !== kind) {
        setKind(target);
        setOffset(0);
      }
      setSelection(item);
      setLaunch(null);
      if (item) {
        setImporting(false);
        setGallery(false);
      }
    },
    [kind],
  );
  const changeKind = useCallback((value: LibraryKind) => showLibrary(value, null), [showLibrary]);
  const openDraft = useCallback(
    (model: WorkflowDraft) => {
      showLibrary(libraryKind(model.getSnapshot().document.kind), { kind: "retained", model });
      setDrafts(false);
    },
    [showLibrary],
  );
  const library = useFetchQuery({
      dataShape: "value",
      staleTimeMs: 1000,
      queryKey: [...workflowQueryRoot(scope), "library", kind, offset],
      enabled: active,
      retry: false,
      queryFn: () => api.list({ scope, kind, offset, includeLegacy: true }),
    }),
    templates = useTemplates(scope, active);
  const select = useCallback(
    (ref: WorkflowRef) => {
      showLibrary(libraryKind(ref.kind), { kind: "entry", ref });
    },
    [showLibrary],
  );
  const copy = useCallback(
    (document: WorkflowAuthoredDocument) => {
      showLibrary(libraryKind(document.kind), { kind: "draft", document, key: document.value.id });
    },
    [showLibrary],
  );
  const ai = useCallback(() => copy(newDocument("ai")), [copy]),
    graph = useCallback(() => copy(newDocument("graph")), [copy]),
    template = useCallback(() => copy(newDocument("template")), [copy]);
  const next = useCallback(() => {
      if (library.data?.nextOffset !== null && library.data?.nextOffset !== undefined)
        setOffset(library.data.nextOffset);
    }, [library.data?.nextOffset]),
    previous = useCallback(() => setOffset((value) => Math.max(0, value - 50)), []);
  const saved = useCallback(() => {
    void refresh();
  }, [refresh]);
  const started = useCallback(
    (entry: WorkflowEntry) => {
      select(entry.ref);
      void refresh();
    },
    [select, refresh],
  );
  const closeLaunch = useCallback(() => setLaunch(null), []),
    showImport = useCallback(() => {
      setImporting((value) => !value);
      setGallery(false);
    }, []),
    showGallery = useCallback(() => {
      setGallery((value) => !value);
      setImporting(false);
    }, []),
    showStorage = useCallback(() => setStorage((value) => !value), []),
    back = useCallback(() => {
      setSelection(null);
      setLaunch(null);
    }, []);
  const emptyMessage = selectionPrompt(kind, !!library.data?.items.length);
  const detail = useMemo(
    () => (
      <LibraryDetail
        emptyMessage={emptyMessage}
        launch={launch}
        selection={selection}
        owner={owner}
        scope={scope}
        active={active}
        templates={templates.data ?? []}
        workspaceId={workspaceId}
        workspaces={workspaces}
        started={started}
        closeLaunch={closeLaunch}
        saved={saved}
        setLaunch={setLaunch}
        copy={copy}
        navigation={navigation}
      />
    ),
    [
      emptyMessage,
      launch,
      selection,
      owner,
      scope,
      active,
      templates.data,
      workspaceId,
      workspaces,
      started,
      closeLaunch,
      saved,
      copy,
      navigation,
    ],
  );
  const list = useMemo(
    () => (
      <View style={styles.content}>
        {library.error ? <Alert variant="error" description={library.error.message} /> : null}
        {library.data?.diagnostics.map((message) => (
          <Alert key={message} variant="warning" description={message} />
        ))}
        {library.data?.items.length === 0 ? (
          <Text style={styles.muted}>
            {kind === "run" ? "No Workflow runs in this scope." : "No saved items in this scope."}
          </Text>
        ) : null}
        {library.data?.items.map((item) => (
          <LibraryRow
            key={workflowRefKey(item.ref)}
            item={item}
            select={select}
            selected={
              selection?.kind === "entry" &&
              workflowRefKey(selection.ref) === workflowRefKey(item.ref)
            }
          />
        ))}
        <View style={styles.actions}>
          <Button variant="ghost" disabled={offset === 0} onPress={previous}>
            Previous results
          </Button>
          <Button variant="ghost" disabled={library.data?.nextOffset === null} onPress={next}>
            More results
          </Button>
        </View>
      </View>
    ),
    [kind, library.error, library.data, select, selection, offset, previous, next],
  );
  return (
    <WorkflowDraftSurface.Provider value={surface}>
      <View style={styles.page}>
        <View style={styles.toolbar}>
          <View style={styles.actions}>
            <Button variant="outline" onPress={ai}>
              New AI Workflow
            </Button>
            <Button variant="outline" onPress={graph}>
              New Graph
            </Button>
            <Button variant="outline" onPress={template}>
              New template
            </Button>
            <Button variant="ghost" onPress={showGallery}>
              Starters
            </Button>
            <Button variant="ghost" onPress={showImport}>
              Import
            </Button>
            <Button variant="ghost" onPress={showStorage}>
              Storage
            </Button>
            <Button variant="ghost" onPress={showDrafts}>
              Drafts
            </Button>
            <Button variant="ghost" onPress={refresh}>
              Refresh
            </Button>
          </View>
          <SettingsSelect label="Library" value={kind} options={kinds} onValueChange={changeKind} />
        </View>
        {storage ? <WorkflowProjectStorage scope={scope} active={active} /> : null}
        {drafts ? (
          <WorkflowDraftList
            owner={owner}
            scope={scope}
            surface={surface}
            active={active}
            open={openDraft}
            discarded={discarded}
          />
        ) : null}
        <LibraryBody
          importing={importing}
          gallery={gallery}
          compact={compact}
          hasDetail={!!selection || !!launch}
          scope={scope}
          active={active}
          started={started}
          copy={copy}
          back={back}
          detail={detail}
          list={list}
        />
      </View>
    </WorkflowDraftSurface.Provider>
  );
}
// Existing screen links carry string params; restored panel state is untrusted JSON.
const workflowNavigation = z
  .object({
    projectHostId: z.string().optional(),
    projectId: z.string().optional(),
    workspaceId: z.string().optional(),
    runId: z.string().optional(),
    location: z.string().optional(),
    storeKey: z.string().optional(),
  })
  .catch({});
function Directory(props: PluginScreenProps | PluginWorkspacePanelProps) {
  const paseo = usePaseo(),
    retained = useRetainedPanelActive(),
    visible = useAppVisible(),
    active = retained && visible && ("active" in props ? props.active === true : true);
  const params = workflowNavigation.parse(props.params),
    hint = params.projectHostId === props.host.id,
    [project, setProject] = useState(
      hint && !("workspaceId" in props) ? (params.projectId ?? "") : "",
    );
  const projects = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 1000,
    queryKey: ["ottoWorkflowProjects", props.host.id],
    enabled: active,
    retry: false,
    queryFn: () => paseo.projects.list(),
  });
  const workspaces = useFetchQuery({
    dataShape: "list",
    staleTimeMs: 1000,
    queryKey: ["ottoWorkflowWorkspaces", props.host.id],
    enabled: active,
    retry: false,
    queryFn: async () => (await paseo.workspaces.list()).entries,
  });
  const panel = "workspaceId" in props;
  const hintedWorkspace = hint ? params.workspaceId : undefined;
  const sourceWorkspaceId = panel ? props.workspaceId : hintedWorkspace;
  const workspace = workspaces.data?.find((item) => item.id === sourceWorkspaceId);
  const { projectId, workspaceId, showProjectPicker } = workflowDirectorySelection(
    panel,
    workspace,
    project,
  );
  const options = useMemo(
    () => [
      { value: "", label: "Choose a project" },
      ...(projects.data?.projects ?? []).map((item) => ({
        value: item.projectId,
        label: item.projectDisplayName,
      })),
    ],
    [projects.data],
  );
  const targets = useMemo(
    () => [
      { value: "", label: "Choose an execution workspace" },
      ...(workspaces.data ?? [])
        .filter((item) => item.projectId === projectId)
        .map((item) => ({ value: item.id, label: item.name })),
    ],
    [workspaces.data, projectId],
  );
  const scope = useMemo<WorkflowScope>(
    () => ({ hostId: props.host.id, projectId }),
    [props.host.id, projectId],
  );
  const initial = WorkflowRef.safeParse({
    scope,
    id: params.runId,
    kind: "run",
    location: params.location,
    storeKey: params.storeKey,
  });
  return (
    <View testID="otto-workflows-page" style={styles.page}>
      {showProjectPicker ? (
        <View style={styles.toolbar}>
          <FeatureScopeSelect
            label="Project"
            value={projectId}
            options={options}
            onChange={setProject}
          />
        </View>
      ) : null}
      {projects.error || workspaces.error ? (
        <Alert
          variant="error"
          description="Project/workspace identity could not be loaded from the selected host."
        />
      ) : null}
      {projectId ? (
        <WorkflowLibrary
          key={`${props.host.id}/${projectId}`}
          scope={scope}
          workspaceId={workspaceId}
          workspaces={targets}
          active={active}
          navigation={props.navigation}
          initial={initial.success ? initial.data : undefined}
        />
      ) : (
        <View style={styles.content}>
          <Text style={styles.muted}>Choose the owning project to browse Workflows.</Text>
        </View>
      )}
    </View>
  );
}
export function WorkflowsScreen(props: PluginScreenProps) {
  const identity = JSON.stringify([
    props.host.id,
    props.params.projectHostId,
    props.params.projectId,
    props.params.runId,
    props.params.location,
    props.params.storeKey,
  ]);
  return (
    <WorkflowApiProvider key={identity}>
      <Directory {...props} />
    </WorkflowApiProvider>
  );
}
export function WorkflowsWorkspace(props: PluginWorkspacePanelProps) {
  return (
    <WorkflowApiProvider key={`${props.host.id}/${props.workspaceId}`}>
      <Directory {...props} />
    </WorkflowApiProvider>
  );
}

function LibraryDetail({
  emptyMessage,
  launch,
  selection,
  owner,
  scope,
  active,
  templates,
  workspaceId,
  workspaces,
  started,
  closeLaunch,
  saved,
  setLaunch,
  copy,
  navigation,
}: {
  emptyMessage: string;
  launch: WorkflowEntry | null;
  selection: Selection;
  owner: object;
  scope: WorkflowScope;
  active: boolean;
  templates: PromptTemplate[];
  workspaceId: string;
  workspaces: { value: string; label: string }[];
  started(entry: WorkflowEntry): void;
  closeLaunch(): void;
  saved(entry: WorkflowEntry): void;
  setLaunch(entry: WorkflowEntry): void;
  copy(document: WorkflowAuthoredDocument): void;
  navigation: Navigation;
}) {
  if (launch)
    return (
      <WorkflowLaunch
        key={launch.revision}
        entry={launch}
        workspaceId={workspaceId}
        workspaces={workspaces}
        active={active}
        started={started}
        close={closeLaunch}
      />
    );
  if (selection?.kind === "draft")
    return (
      <DocumentEditor
        key={selection.key}
        document={selection.document}
        origin={null}
        owner={owner}
        scope={scope}
        active={active}
        templates={templates}
        saved={saved}
        run={setLaunch}
        copy={copy}
      />
    );
  if (selection?.kind === "retained")
    return (
      <WorkflowEditor
        key={selection.model.localKey}
        model={selection.model}
        active={active}
        templates={templates}
        saved={saved}
        run={setLaunch}
        copy={copy}
      />
    );
  if (selection?.kind === "entry")
    return (
      <SavedDetail
        reference={selection.ref}
        owner={owner}
        active={active}
        templates={templates}
        saved={saved}
        run={setLaunch}
        copy={copy}
        navigation={navigation}
      />
    );
  return (
    <View style={styles.content}>
      <Text style={styles.muted}>{emptyMessage}</Text>
    </View>
  );
}

function LibraryBody({
  importing,
  gallery,
  compact,
  hasDetail,
  scope,
  active,
  started,
  copy,
  back,
  detail,
  list,
}: {
  importing: boolean;
  gallery: boolean;
  compact: boolean;
  hasDetail: boolean;
  scope: WorkflowScope;
  active: boolean;
  started(entry: WorkflowEntry): void;
  copy(document: WorkflowAuthoredDocument): void;
  back(): void;
  detail: ReactNode;
  list: ReactNode;
}) {
  if (importing)
    return (
      <ScrollView>
        <WorkflowImport scope={scope} active={active} imported={started} />
      </ScrollView>
    );
  if (gallery)
    return (
      <ScrollView>
        <Gallery copy={copy} />
      </ScrollView>
    );
  if (compact)
    return (
      <ScrollView>
        {hasDetail ? (
          <View>
            <Button variant="ghost" onPress={back}>
              Workflows library
            </Button>
            {detail}
          </View>
        ) : (
          list
        )}
      </ScrollView>
    );
  return (
    <View style={styles.columns}>
      <ScrollView testID="workflow-library-list" style={styles.list}>
        {list}
      </ScrollView>
      <ScrollView testID="workflow-library-detail" style={styles.column}>
        {detail}
      </ScrollView>
    </View>
  );
}
