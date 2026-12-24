import { useCallback, useMemo, useState } from "react";

import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { KanbanPage, type KanbanScope } from "@getpaseo/plugin/client/otto-kanban";
import { getEditableBoard, mutateBoard, getJiraCreateOptions } from "../shared/rpc.js";
import type { ReadJiraCreation } from "./jira-creation-draft.js";
import type { ActionMode, BoardActionModel } from "./action-form.js";
import { newBoardOperationId } from "./action-form.js";
import type { BoardActionDrafts } from "./action-drafts.js";
import { ActionEditor, OpenCardEditor } from "./action-editor.js";
import type { ProjectChoice } from "./project-selection.js";
import { useRead, type ReadState } from "./use-read.js";
import { useBoardObservation } from "./use-board-observation.js";

function shouldPoll(active: boolean, state: ReadState<{ status: string }>) {
  const value = state.status === "ready" ? state.value : state.previous;
  return active && value !== undefined && value.status !== "unconfigured";
}
function displayedValue<T>(state: ReadState<T>): T | null {
  if (state.status === "ready") return state.value;
  if (state.status === "loading") return state.previous ?? null;
  return null;
}
export function BoardPanel({
  project,
  host,
  layout,
  scope,
  navigation,
  actionDrafts,
  active,
}: {
  project: ProjectChoice;
  host: PluginScreenProps["host"];
  layout: PluginScreenProps["layout"];
  scope: KanbanScope;
  navigation: PluginScreenProps["navigation"];
  actionDrafts: BoardActionDrafts;
  active: boolean;
}) {
  const read = useRpc(getEditableBoard);
  const mutate = useRpc(mutateBoard);
  const readCreationOptions = useRpc(getJiraCreateOptions);
  const [cardId, setCardId] = useState<string | undefined>();
  const [columnId, setColumnId] = useState("");
  const [editor, setEditor] = useState<BoardActionModel | null>(() =>
    actionDrafts.get({ hostId: host.id, projectId: project.projectId }),
  );
  const [saved, setSaved] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const refreshBoard = useCallback(() => setRefresh((value) => value + 1), []);
  const [pollRetry, setPollRetry] = useState(0);
  const refreshAndReconnect = useCallback(() => {
    refreshBoard();
    setPollRetry((value) => value + 1);
  }, [refreshBoard]);
  const load = useCallback(
    () => read({ binding: { hostId: host.id, projectId: project.projectId }, cardId }),
    [read, host.id, project.projectId, cardId],
  );
  const state = useRead({
    key: JSON.stringify([host.id, project.projectId, cardId, refresh]),
    scope: JSON.stringify([host.id, project.projectId, cardId]),
    enabled: true,
    load,
    errorMessage: "The board could not be read from the selected host.",
  });
  const openProjectSettings = navigation?.openProjectSettings;
  const openSettings = useCallback(() => {
    openProjectSettings?.({ serverId: host.id, projectId: project.projectId });
  }, [openProjectSettings, host.id, project.projectId]);
  // Retain the matching board while a background read is pending, so polling
  // cannot tear down an open column picker or move its scroll position.
  const board = displayedValue(state);
  const refreshFromPoll = useCallback(() => {
    // A background read must not unmount an open editor or adopt a new origin.
    // Closing/applying already rereads canonical state; writes still use CAS.
    if (editor || cardId) return;
    refreshBoard();
  }, [editor, cardId, refreshBoard]);
  const pollingFailed = useBoardObservation({
    active: shouldPoll(active, state),
    hostId: host.id,
    projectId: project.projectId,
    retry: pollRetry,
    changed: refreshFromPoll,
  });
  const readCreation = useCallback<ReadJiraCreation>(
    async (selection) => {
      if (board?.status !== "ready")
        return {
          ok: false,
          error: { code: "unavailable", message: "Refresh the board before creating an issue." },
        };
      return readCreationOptions({
        binding: board.binding,
        expectedSettingsRevision: board.settingsRevision,
        expectedBoardRevision: board.snapshot.board.revision,
        ...selection,
      });
    },
    [board, readCreationOptions],
  );
  const open = useCallback(
    (mode: ActionMode) => {
      if (board?.status !== "ready") return;
      const model = actionDrafts.open({
        origin: {
          binding: board.binding,
          settingsRevision: board.settingsRevision,
          snapshot: board.snapshot,
          cardId,
        },
        mode,
        operationId: newBoardOperationId,
        submit: mutate,
        readCreation,
      });
      setSaved(false);
      setEditor(model);
    },
    [board, actionDrafts, cardId, mutate, readCreation],
  );
  const create = useCallback(() => open("create"), [open]);
  const link = useCallback(() => open("link"), [open]);
  const closeEditor = useCallback(() => {
    if (editor && !actionDrafts.discard(editor)) return;
    setEditor(null);
    setCardId(undefined);
    refreshBoard();
  }, [editor, actionDrafts, refreshBoard]);
  const applied = useCallback(() => {
    setSaved(true);
    closeEditor();
  }, [closeEditor]);
  const back = useCallback(() => setCardId(undefined), []);
  const cardApplied = useCallback(() => {
    setSaved(true);
    back();
    refreshBoard();
  }, [back, refreshBoard]);
  const cardOrigin = useMemo(
    () =>
      board?.status === "ready" && cardId
        ? {
            binding: board.binding,
            settingsRevision: board.settingsRevision,
            snapshot: board.snapshot,
            cardId,
          }
        : null,
    [board, cardId],
  );
  const selection = useMemo(
    () => ({ columnId, onColumnChange: setColumnId, onSelectCard: setCardId }),
    [columnId],
  );
  let error = "";
  if (state.status === "error") error = state.message;
  else if (board?.status === "error") error = board.error.message;
  if (editor || cardOrigin) {
    return (
      <KanbanPage scope={scope} compact={layout.compact}>
        {editor ? <ActionEditor model={editor} onClose={closeEditor} onApplied={applied} /> : null}
        {!editor && cardOrigin ? (
          <OpenCardEditor
            origin={cardOrigin}
            drafts={actionDrafts}
            submit={mutate}
            onClose={back}
            onApplied={cardApplied}
          />
        ) : null}
      </KanbanPage>
    );
  }
  const current = board?.status === "ready" ? board.snapshot.board : undefined;
  return (
    <KanbanPage
      scope={scope}
      compact={layout.compact}
      selection={selection}
      board={current}
      unconfigured={board?.status === "unconfigured"}
      loading={state.status === "loading"}
      error={error}
      pollingFailed={pollingFailed}
      saved={saved}
      onRefresh={refreshAndReconnect}
      onSettings={openProjectSettings ? openSettings : undefined}
      onBack={cardId ? back : undefined}
      onCreate={current?.capabilities.create ? create : undefined}
      onLink={current?.capabilities.link ? link : undefined}
    />
  );
}
