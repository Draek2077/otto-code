import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import {
  ScrollView,
  SettingsButton,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import {
  newBoardOperationId,
  type BoardActionModel,
  type ActionMode,
  type ActionOrigin,
  type ActionState,
  type openBoardAction,
} from "./action-form.js";
import type { BoardActionDrafts } from "./action-drafts.js";
import { ActionValue } from "./action-value.js";
import { JiraCreationInputs } from "./jira-creation-inputs.js";

const scrollStyle = { flex: 1, minHeight: 0 } as const;
// The board fills the pane. Only the editor uses PageLayout's bounded content rails.
const panelStyle = {
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingHorizontal: 16,
  paddingTop: 16,
} as const;
const buttonsStyle = {
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 8,
} as const;
function defaultColumnLabel(mode: ActionMode, provider: string) {
  if (mode === "move") return "Choose a column";
  return provider === "jira" ? "Jira default column" : "Unassigned";
}
function ReadOnlyFields({ model }: { model: BoardActionModel }) {
  const rows = model.origin.snapshot.cardFields[model.origin.cardId ?? ""] ?? [];
  return (
    <>
      {rows.map((field) => (
        <SettingsRow
          key={field.fieldId}
          label={
            model.origin.snapshot.fields.find((definition) => definition.id === field.fieldId)
              ?.name ?? field.fieldId
          }
          hint={field.display}
        />
      ))}
    </>
  );
}
export function OpenCardEditor({
  origin,
  drafts,
  submit,
  onClose,
  onApplied,
}: {
  origin: ActionOrigin;
  drafts: BoardActionDrafts;
  submit: Parameters<typeof openBoardAction>[0]["submit"];
  onClose(): void;
  onApplied(): void;
}) {
  const [model] = useState(() =>
    drafts.open({ origin, mode: "edit", operationId: newBoardOperationId, submit }),
  );
  const close = useCallback(() => {
    if (drafts.discard(model)) onClose();
  }, [drafts, model, onClose]);
  const applied = useCallback(() => {
    if (drafts.discard(model)) onApplied();
  }, [drafts, model, onApplied]);
  return <ActionEditor model={model} onClose={close} onApplied={applied} />;
}
export function ActionEditor({
  model,
  onClose,
  onApplied,
}: {
  model: BoardActionModel;
  onClose(): void;
  onApplied(): void;
}) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const lifecycle = useRef({ active: true });
  useEffect(() => {
    const authority = { active: true };
    lifecycle.current = authority;
    return () => {
      authority.active = false;
    };
  }, []);
  const submit = useCallback(async () => {
    const authority = lifecycle.current;
    const result = await model.submit();
    if (authority.active && result?.status === "applied") onApplied();
  }, [model, onApplied]);
  const close = useCallback(() => {
    if (!model.getSnapshot().saved && (model.getSnapshot().dirty || model.getSnapshot().blocked))
      setConfirmDiscard(true);
    else onClose();
  }, [model, onClose]);
  const keep = useCallback(() => setConfirmDiscard(false), []);
  const modes = useMemo(() => {
    const names: { value: ActionMode; label: string }[] = model.origin.cardId
      ? [
          { value: "edit", label: "Edit field" },
          { value: "move", label: "Move card" },
          { value: "remove", label: "Remove from board" },
        ]
      : [
          { value: "create", label: "Create card" },
          {
            value: "link",
            label:
              model.origin.snapshot.board.provider === "jira"
                ? "Link backlog issue"
                : "Link issue or pull request",
          },
        ];
    return names.filter((mode) => model.origin.snapshot.board.capabilities[mode.value]);
  }, [model]);
  const columns = useMemo(() => {
    const available = model.origin.cardId
      ? (model.origin.snapshot.allowedMoves[model.origin.cardId] ?? [])
      : model.origin.snapshot.board.columns
          .filter((column) => column.id !== "otto:unassigned")
          .map((column) => column.id);
    return [
      { value: "", label: defaultColumnLabel(state.mode, model.origin.snapshot.board.provider) },
      ...model.origin.snapshot.board.columns
        .filter((column) => available.includes(column.id))
        .map((column) => ({ value: column.id, label: column.title })),
    ];
  }, [model, state.mode]);
  const fields = useMemo(() => {
    const editable = new Set(
      (model.origin.snapshot.cardFields[model.origin.cardId ?? ""] ?? [])
        .filter((row) => row.editable)
        .map((row) => row.fieldId),
    );
    return [
      { value: "", label: "Choose a field" },
      ...model.origin.snapshot.fields
        .filter((field) => editable.has(field.id))
        .map((field) => ({ value: field.id, label: field.name })),
    ];
  }, [model]);
  return (
    <ScrollView
      style={scrollStyle}
      contentContainerStyle={panelStyle}
      keyboardShouldPersistTaps="handled"
      testID="kanban-action-form"
    >
      <SettingsSection title={modes.length ? "Board action" : "Read-only card"}>
        <ActionInputs model={model} state={state} modes={modes} columns={columns} fields={fields} />
        {confirmDiscard ? (
          <SettingsCard>
            <SettingsRow label="Discard these local edits?">
              <View style={buttonsStyle}>
                <SettingsButton size="sm" onPress={keep} variant="outline">
                  Keep editing
                </SettingsButton>
                <SettingsButton size="sm" onPress={onClose} variant="destructive">
                  Discard and close
                </SettingsButton>
              </View>
            </SettingsRow>
          </SettingsCard>
        ) : (
          <View style={buttonsStyle}>
            <SettingsButton size="sm" onPress={close} disabled={state.busy} variant="outline">
              Close
            </SettingsButton>
            {modes.length ? (
              <SettingsButton
                size="sm"
                onPress={submit}
                disabled={!model.canSubmit()}
                variant={state.mode === "remove" ? "destructive" : "default"}
              >
                {state.busy ? "Applying..." : "Apply action"}
              </SettingsButton>
            ) : null}
          </View>
        )}
      </SettingsSection>
    </ScrollView>
  );
}
// SettingsCard adds dividers between direct children, so keep each input a distinct row.
function columnActionRows(
  model: BoardActionModel,
  state: ActionState,
  columns: { value: string; label: string }[],
  disabled: boolean,
) {
  const rows = [];
  if (state.mode === "create") {
    if (model.creation) {
      rows.push(<JiraCreationInputs key="jira" draft={model.creation} disabled={disabled} />);
    }
    rows.push(
      <SettingsInput
        key="title"
        label="Title"
        initialValue={state.title}
        onChangeText={model.setTitle}
        disabled={disabled}
      />,
      <SettingsInput
        key="description"
        label="Description"
        initialValue={state.description}
        onChangeText={model.setDescription}
        disabled={disabled}
      />,
    );
  } else if (state.mode === "link") {
    const jira = model.origin.snapshot.board.provider === "jira";
    rows.push(
      <SettingsInput
        key="reference"
        label={jira ? "Backlog issue key or URL" : "Issue or pull request URL"}
        hint={
          jira
            ? "Choose an issue already in this board's backlog. Otto moves it through Jira's workflow without changing the board filter."
            : undefined
        }
        initialValue={state.reference}
        onChangeText={model.setReference}
        disabled={disabled}
      />,
    );
  } else if (state.mode !== "move") {
    return null;
  }
  rows.push(
    <SettingsSelect
      key="column"
      label="Column"
      value={state.columnId}
      options={columns}
      onValueChange={model.setColumn}
      disabled={disabled}
    />,
  );
  return rows;
}
function ActionInputs({
  model,
  state,
  modes,
  columns,
  fields,
}: {
  model: BoardActionModel;
  state: ActionState;
  modes: { value: ActionMode; label: string }[];
  columns: { value: string; label: string }[];
  fields: { value: string; label: string }[];
}) {
  const card = model.origin.snapshot.board.cards.find((row) => row.id === model.origin.cardId);
  const definition = model.origin.snapshot.fields.find((field) => field.id === state.fieldId);
  const disabled = state.busy || state.blocked;
  const mode = modes.length ? state.mode : null;
  return (
    <SettingsCard>
      {card ? <SettingsRow label={card.title} hint={card.description || undefined} /> : null}
      {mode ? (
        <SettingsSelect
          label="Action"
          value={mode}
          options={modes}
          onValueChange={model.setMode}
          disabled={disabled}
        />
      ) : (
        <ReadOnlyFields model={model} />
      )}
      {mode ? columnActionRows(model, state, columns, disabled) : null}
      {mode === "edit" ? (
        <SettingsSelect
          label="Field"
          value={state.fieldId}
          options={fields}
          onValueChange={model.setField}
          disabled={disabled}
        />
      ) : null}
      {mode === "edit" && definition ? (
        <ActionValue key={definition.id} model={model} state={state} field={definition} />
      ) : null}
      {mode === "remove" ? (
        <SettingsRow
          label="Remove this card from the board?"
          hint="The linked issue or pull request is kept."
        >
          <SettingsButton
            size="sm"
            variant="outline"
            onPress={model.confirmRemove}
            disabled={disabled || state.confirmRemove}
          >
            {state.confirmRemove ? "Removal confirmed" : "Confirm removal"}
          </SettingsButton>
        </SettingsRow>
      ) : null}
      {state.error ? <SettingsRow label="Action failed" error={state.error} /> : null}
      {state.saved ? <SettingsRow label="Board action applied" /> : null}
      {state.blocked && !state.saved ? (
        <SettingsRow label="Check the provider before starting another action. Close this form and refresh to reconcile the board." />
      ) : null}
    </SettingsCard>
  );
}
