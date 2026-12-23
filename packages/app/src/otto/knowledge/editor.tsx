import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ScrollView, View, Text } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  KnowledgeDeliverySchema,
  KnowledgeDispositionSchema,
  KnowledgeKindSchema,
  KnowledgeReviewSchema,
  type KnowledgeScope,
} from "@getpaseo/plugin/otto/project-knowledge";
import { SettingsCard, SettingsSelect } from "@/components/settings";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { confirmDialog } from "@/utils/confirm-dialog";
import type { KnowledgeEditorModel, EditorFields } from "./editor-model";
import type { KnowledgeEditorDrafts } from "./editor-drafts";
import { styles } from "./styles";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useIsCompactFormFactor } from "@/constants/layout";
import { KnowledgeLockRecovery } from "./lock-recovery";

type TextField =
  | "id"
  | "title"
  | "body"
  | "tags"
  | "reason"
  | "completed"
  | "total"
  | "unit"
  | "sourceUrl";
const display = (value: string) => value.replaceAll("_", " ");
const kindOptions = KnowledgeKindSchema.options.map((value) => ({ value, label: display(value) }));
const reviewOptions = [
  { value: "proposed", label: "Draft" },
  { value: "confirmed", label: "Confirmed" },
  { value: "superseded", label: "History" },
];
const deliveryOptions = KnowledgeDeliverySchema.options.map((value) => ({
  value,
  label: display(value),
}));
const referenceOptions = KnowledgeDispositionSchema.options.map((value) => ({
  value,
  label: display(value),
}));
// FormTextInput splits a plain style into input/chrome styles; keep layout
// values plain rather than passing a web Unistyles class through that split.
const bodyStyle = { minHeight: 220, textAlignVertical: "top" } as const;
const reasonStyle = { minHeight: 80, textAlignVertical: "top" } as const;
function textStyle(field: TextField, multiline: boolean) {
  if (!multiline) return undefined;
  return field === "body" ? bodyStyle : reasonStyle;
}

function TextField({
  model,
  field,
  label,
  multiline = false,
}: {
  model: KnowledgeEditorModel;
  field: TextField;
  label: string;
  multiline?: boolean;
}) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const compact = useIsCompactFormFactor();
  const change = useCallback((value: string) => model.set(field, value), [model, field]);
  return (
    <Field label={label}>
      <FormTextInput
        initialValue={state.fields[field]}
        onChangeText={change}
        accessibilityLabel={label}
        multiline={multiline}
        style={textStyle(field, multiline)}
        editable={!state.busy}
        size={compact ? "md" : "sm"}
      />
    </Field>
  );
}

function SelectFields({
  model,
  fields,
  busy,
}: {
  model: KnowledgeEditorModel;
  fields: EditorFields;
  busy: boolean;
}) {
  const kind = useCallback(
    (value: string) => model.set("kind", KnowledgeKindSchema.parse(value)),
    [model],
  );
  const review = useCallback(
    (value: string) => model.set("status", KnowledgeReviewSchema.parse(value)),
    [model],
  );
  const delivery = useCallback(
    (value: string) => model.set("deliveryStatus", KnowledgeDeliverySchema.parse(value)),
    [model],
  );
  const reference = useCallback(
    (value: string) => model.set("disposition", KnowledgeDispositionSchema.parse(value)),
    [model],
  );
  return (
    <>
      {fields.action === "create" ? (
        <SettingsSelect
          label="Kind"
          value={fields.kind}
          options={kindOptions}
          onValueChange={kind}
          disabled={busy}
        />
      ) : null}
      {fields.action === "review" ? (
        <SettingsSelect
          label="Review status"
          value={fields.status}
          options={reviewOptions}
          onValueChange={review}
          disabled={busy}
        />
      ) : null}
      {fields.action === "delivery" ? (
        <SettingsSelect
          label="Delivery"
          value={fields.deliveryStatus}
          options={deliveryOptions}
          onValueChange={delivery}
          disabled={busy}
        />
      ) : null}
      {fields.action === "reference" ? (
        <SettingsSelect
          label="Evaluation"
          value={fields.disposition}
          options={referenceOptions}
          onValueChange={reference}
          disabled={busy}
        />
      ) : null}
    </>
  );
}

function EditorFields({ model }: { model: KnowledgeEditorModel }) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const action = state.fields.action;
  const named = action === "create" || action === "describe";
  const body = new Set(["create", "truth", "root", "evidence"]).has(action);
  return (
    <>
      {["create", "review", "delivery", "reference"].includes(action) ? (
        <SettingsCard>
          <SelectFields model={model} fields={state.fields} busy={state.busy} />
        </SettingsCard>
      ) : null}
      {action === "create" ? <TextField model={model} field="id" label="Page ID" /> : null}
      {named ? (
        <>
          <TextField model={model} field="title" label="Title" />
          <TextField model={model} field="tags" label="Tags, separated by commas" />
        </>
      ) : null}
      {body ? (
        <TextField
          model={model}
          field="body"
          label={action === "evidence" ? "Evidence" : "Markdown"}
          multiline
        />
      ) : null}
      {action === "delivery" ? (
        <>
          <TextField model={model} field="completed" label="Completed" />
          <TextField model={model} field="total" label="Total" />
          <TextField model={model} field="unit" label="Progress unit" />
        </>
      ) : null}
      {action === "reference" || action === "evidence" ? (
        <TextField model={model} field="sourceUrl" label="Source" />
      ) : null}
      {action !== "create" && action !== "root" && action !== "evidence" ? (
        <TextField model={model} field="reason" label="Reason" multiline />
      ) : null}
    </>
  );
}

export function KnowledgeEditor({
  scope,
  model,
  drafts,
  onSaved,
  onCancel,
}: {
  scope: KnowledgeScope;
  model: KnowledgeEditorModel;
  drafts: KnowledgeEditorDrafts;
  onSaved(): void;
  onCancel(): void;
}) {
  const seed = model.seed;
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  useEffect(() => {
    model.activate();
    return drafts.retain(scope, model);
  }, [model, drafts, scope]);
  const retained = useRetainedPanelActive();
  const visible = useAppVisible();
  useEffect(() => model.setActive(retained && visible), [model, retained, visible]);
  const save = useCallback(async () => {
    const authority = model.getAuthority();
    if (state.fields.action === "purge") {
      if (
        !(await confirmDialog({
          title: "Permanently delete this page?",
          message:
            "This removes the canonical page and its entire history, and repairs links in current pages and roots. Historical references in other pages and recovery copies from earlier storage or format changes remain unchanged.",
          confirmLabel: "Delete permanently",
          destructive: true,
        }))
      )
        return;
    }
    if (state.fields.action === "review" && state.fields.status !== "proposed") {
      if (
        !(await confirmDialog({
          title: "Change review status?",
          message:
            "This is an explicit human review action. The reason is retained in the page history.",
          confirmLabel: "Confirm review",
        }))
      )
        return;
    }
    if (await model.save(authority)) onSaved();
  }, [model, onSaved, state.fields.action, state.fields.status]);
  const cancel = useCallback(async () => {
    if (state.busy) return;
    const authority = model.getAuthority();
    if (
      await confirmDialog({
        title: "Discard this draft?",
        message: "Saved Knowledge will remain unchanged.",
        confirmLabel: "Discard",
        destructive: true,
      })
    )
      if (model.getAuthority() === authority) onCancel();
  }, [state.busy, onCancel, model]);
  const destructive = state.fields.action === "purge";
  const reload = useCallback(
    () =>
      model.reload(() =>
        confirmDialog({
          title: "Discard local edits and reload?",
          message:
            "This replaces your local draft with the currently saved Knowledge. A creation that already succeeded opens as an existing page. If it cannot be read, your draft will be kept.",
          confirmLabel: "Reload saved page",
          destructive: true,
        }),
      ),
    [model],
  );
  const saveLabel = destructive ? "Delete permanently" : "Save";
  return (
    <View style={editorStyles.frame}>
      <View style={editorStyles.form} testID="knowledge-editor">
        <View style={editorStyles.heading}>
          <Text style={editorStyles.title} accessibilityRole="header" numberOfLines={2}>
            {seed.page?.title ?? (seed.root ? `Edit ${seed.root.slug}` : "New entry")}
          </Text>
          {destructive ? (
            <Text style={styles.hint}>
              This will remove the page and its history. Deletion requires a reason and
              confirmation.
            </Text>
          ) : null}
          {state.fields.action === "create" ? (
            <Text style={styles.hint}>
              Save a draft for review. Use lowercase letters, numbers and hyphens for the page ID.
            </Text>
          ) : null}
        </View>
        {state.error ? <Alert variant="error" description={state.error} /> : null}
        <ScrollView
          style={styles.page}
          contentContainerStyle={editorStyles.fields}
          keyboardShouldPersistTaps="handled"
        >
          {state.lockBlocked ? (
            <KnowledgeLockRecovery scope={scope} active={retained && visible} />
          ) : null}
          <EditorFields key={state.reloadVersion} model={model} />
        </ScrollView>
        <View style={editorStyles.actions}>
          {model.supportsReload() ? (
            <Button onPress={reload} disabled={state.busy} size="sm" variant="ghost">
              {state.reloading ? "Reloading..." : "Reload saved page"}
            </Button>
          ) : null}
          <View style={styles.toolbarSpacer} />
          <View style={styles.controls}>
            <Button onPress={cancel} disabled={state.busy} size="sm" variant="ghost">
              Cancel
            </Button>
            <Button
              onPress={save}
              size="sm"
              disabled={state.busy || state.blocked}
              variant={destructive ? "destructive" : "default"}
            >
              {state.busy && !state.reloading ? "Saving..." : saveLabel}
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
const editorStyles = StyleSheet.create((theme) => ({
  frame: { flex: 1, minHeight: 0, paddingHorizontal: theme.spacing[4] },
  form: { flex: 1, minHeight: 0, width: "100%", maxWidth: 720, alignSelf: "center" },
  heading: { paddingTop: theme.spacing[4], paddingBottom: theme.spacing[3], gap: theme.spacing[1] },
  title: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  fields: {
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[1],
    paddingVertical: theme.spacing[2],
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[1],
    paddingVertical: theme.spacing[2],
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    justifyContent: "flex-end",
  },
}));
