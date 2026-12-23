import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Text, View, ScrollView } from "react-native";
import { featureBrowserStyles as browser } from "../ui/feature-browser";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import {
  createArtifact,
  createArtifactWithEffort,
  type ArtifactScope,
  type ArtifactSummary,
} from "@getpaseo/plugin/otto/artifacts";
import { Button } from "@/components/ui/button";
import { SelectField, type SelectFieldOption } from "@/components/ui/select-field";
import { formatThinkingOptionLabel } from "@/agent-controls/labels";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostFeature } from "@/runtime/host-features";
import { filterSelectableModels, findModelByReference } from "@/provider-selection/model-catalog";
import { Alert } from "@/components/ui/alert";
import { ArtifactTextField } from "./detail";
import { artifactCreateDraftFor, discardArtifactCreateDraft } from "./model";
import { ReviewModelPicker } from "../knowledge/review-model-picker";
import { confirmDialog } from "@/utils/confirm-dialog";
import { styles } from "./styles";
function CreationEffort({
  supported,
  options,
  selected,
  value,
  disabled,
  onChange,
}: {
  supported: boolean;
  options: SelectFieldOption<string>[];
  selected: SelectFieldOption<string> | undefined;
  value?: string;
  disabled: boolean;
  onChange(value: string): void;
}) {
  const reset = useCallback(() => onChange(""), [onChange]);
  if (!supported) {
    if (!value) return <Text style={styles.muted}>Update the host to choose artifact effort.</Text>;
    return (
      <>
        <Text style={styles.muted}>
          {`Update the host to use the draft’s effort (${selected?.label ?? value}) or choose the provider default.`}
        </Text>
        <Button variant="outline" size="sm" disabled={disabled} onPress={reset}>
          Use provider default
        </Button>
      </>
    );
  }
  return (
    <SelectField
      label="Effort"
      value={value ?? ""}
      selectedDisplay={selected ?? null}
      options={options}
      onChange={onChange}
      placeholder="Select effort"
      emptyText="No effort options found"
      desktopPlacement="top-start"
      disabled={disabled}
      error={
        selected
          ? null
          : "The selected effort is unavailable. Choose another effort or the provider default."
      }
    />
  );
}

export function ArtifactCreate({
  scope,
  active,
  created,
  close,
}: {
  scope: ArtifactScope;
  active: boolean;
  created(item: ArtifactSummary): void;
  close(): void;
}) {
  const owner = usePaseo(),
    create = useRpc(createArtifact),
    createWithEffort = useRpc(createArtifactWithEffort);
  // COMPAT(ottoArtifactCreationEffort): added on Paseo v0.12.0. Remove after
  // 2027-06-16 once all supported Artifacts hosts handle explicit effort.
  const supportsEffort = useHostFeature(scope.hostId, "ottoArtifactCreationEffort");
  const [model] = useState(() => artifactCreateDraftFor(owner, scope));
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  useEffect(() => {
    if (active) return model.activate();
  }, [model, active]);
  const changeName = useCallback((value: string) => model.edit("name", value), [model]);
  const changeDescription = useCallback(
    (value: string) => model.edit("description", value),
    [model],
  );
  const { entries } = useProvidersSnapshot(scope.hostId, { enabled: active });
  const efforts = useMemo(() => {
    const selected = state.selection;
    if (!selected || selected.profileId) return [];
    const provider = entries?.find(
      (entry) => entry.provider === selected.provider && entry.enabled && entry.status === "ready",
    );
    const models = filterSelectableModels(provider?.models ?? null);
    const options = findModelByReference(models, selected.model)?.thinkingOptions ?? [];
    const defaultOption = options.find((option) => option.id === "default");
    return [
      {
        id: "default",
        value: "",
        label: defaultOption ? formatThinkingOptionLabel(defaultOption) : "Provider default",
      },
      ...options
        .filter((option) => option.id !== "default")
        .map((option) => ({
          id: option.id,
          value: option.id,
          label: formatThinkingOptionLabel(option),
          description: option.description,
        })),
    ];
  }, [entries, state.selection]);
  const effort = efforts.find((option) => option.value === (state.thinkingOptionId ?? ""));
  const unavailable = !!state.thinkingOptionId && (!supportsEffort || !effort);
  const disabled = !active || state.busy || state.blocked;
  const changeEffort = useCallback((value: string) => model.selectEffort(value), [model]);
  const submit = useCallback(async () => {
    if (unavailable) return;
    const accepted = await model.submit(async (input) => {
      const { selection } = input;
      const result = selection?.thinkingOptionId
        ? await createWithEffort({
            ...input,
            selection: { ...selection, thinkingOptionId: selection.thinkingOptionId },
          })
        : await create(input);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    });
    if (accepted) {
      discardArtifactCreateDraft(owner, scope);
      created(accepted);
    }
  }, [model, create, createWithEffort, owner, scope, created, unavailable]);
  const discard = useCallback(async () => {
    if (
      await confirmDialog({
        title: "Discard creation draft?",
        message:
          "Check the library first if creation may have completed. Discard this local draft?",
        confirmLabel: "Discard draft",
        cancelLabel: "Keep draft",
      })
    ) {
      discardArtifactCreateDraft(owner, scope);
      close();
    }
  }, [owner, scope, close]);
  return (
    <View style={styles.column} testID="artifact-create-form">
      <ScrollView
        style={styles.column}
        contentContainerStyle={styles.form}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>New artifact</Text>
        <ArtifactTextField
          label="Artifact name"
          value={state.name}
          onChange={changeName}
          disabled={state.busy}
        />
        <ArtifactTextField
          label="Describe the artifact"
          value={state.description}
          onChange={changeDescription}
          multiline
          disabled={state.busy}
        />
        <ReviewModelPicker artificer="create" model={model} hostId={scope.hostId} active={active} />
        {efforts.length > 1 || unavailable ? (
          <CreationEffort
            supported={supportsEffort}
            options={efforts}
            selected={effort}
            value={state.thinkingOptionId}
            disabled={disabled}
            onChange={changeEffort}
          />
        ) : null}
        {state.error ? <Alert variant="error" description={state.error} /> : null}
        {state.created ? (
          <Text
            style={styles.muted}
          >{`Created artifact: ${state.created.id}. Find it in the library.`}</Text>
        ) : null}
      </ScrollView>
      <View style={browser.toolbar}>
        <Button
          size="sm"
          variant="default"
          disabled={disabled || unavailable}
          loading={state.busy}
          onPress={submit}
        >
          Create artifact
        </Button>
        <Button size="sm" variant="outline" disabled={state.busy} onPress={close}>
          Keep draft and close
        </Button>
        <Button size="sm" variant="ghost" disabled={state.busy} onPress={discard}>
          Discard draft
        </Button>
      </View>
    </View>
  );
}
