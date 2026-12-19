import {
  createContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { View, Text } from "react-native";
import type { WorkflowScope } from "@getpaseo/plugin/otto/workflows";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/utils/confirm-dialog";
import { workflowDrafts, discardWorkflowDraft } from "./draft-store";
import type { WorkflowDraft } from "./draft";
import { styles } from "./styles";
export const WorkflowDraftSurface = createContext("library");
export function WorkflowDraftList({
  owner,
  scope,
  surface,
  active,
  open,
  discarded,
}: {
  owner: object;
  scope: WorkflowScope;
  surface: string;
  active: boolean;
  open(model: WorkflowDraft): void;
  discarded(model: WorkflowDraft, key: string): void;
}) {
  const [, setRevision] = useState(0);
  const changed = useCallback(
    (model: WorkflowDraft, key: string) => {
      setRevision((value) => value + 1);
      discarded(model, key);
    },
    [discarded],
  );
  return (
    <View style={styles.content}>
      <Text style={styles.title}>Retained local drafts</Text>
      {workflowDrafts(owner, scope, surface).map((model) => (
        <DraftRow
          key={model.localKey}
          model={model}
          owner={owner}
          active={active}
          open={open}
          changed={changed}
        />
      ))}
    </View>
  );
}
function DraftRow({
  model,
  owner,
  active,
  open,
  changed,
}: {
  model: WorkflowDraft;
  owner: object;
  active: boolean;
  open(model: WorkflowDraft): void;
  changed(model: WorkflowDraft, key: string): void;
}) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot),
    select = useCallback(() => open(model), [open, model]);
  const lifetime = useRef(0);
  useLayoutEffect(
    () => () => {
      lifetime.current++;
    },
    [active, owner, model],
  );
  const discard = useCallback(async () => {
    const current = lifetime.current;
    const before = model.getSnapshot();
    if (!active || before.busy) return;
    if (
      await confirmDialog({
        title: "Discard local Workflow draft?",
        message:
          "Discard only these local edits? Saved documents, accepted runs and unknown host writes are unchanged.",
        confirmLabel: "Discard draft",
        cancelLabel: "Keep",
      })
    ) {
      // Never apply a stale dialog to a different surface or newer local edits.
      if (lifetime.current !== current || model.getSnapshot() !== before) return;
      discardWorkflowDraft(owner, model, (key) => changed(model, key));
    }
  }, [active, model, owner, changed]);
  return (
    <View style={styles.card}>
      <Text
        style={styles.text}
      >{`${state.document.value.id} · ${state.dirty ? "unsaved edits" : "saved"}${state.blocked ? " · inspect before another write" : ""}`}</Text>
      <View style={styles.actions}>
        <Button onPress={select} variant="outline">
          Open draft
        </Button>
        <Button onPress={discard} disabled={!active || state.busy} variant="ghost">
          Discard local draft
        </Button>
      </View>
    </View>
  );
}
