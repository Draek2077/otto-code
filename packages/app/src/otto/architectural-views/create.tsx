import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ScrollView, Text, View } from "react-native";
import { useFetchQuery } from "@/data/query";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/form-field";
import { SearchField } from "@/components/ui/search-field";
import { SelectField } from "@/components/ui/select-field";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import {
  ViewKind,
  createViewDraft,
  readViewSources,
  type ViewDraft,
  type ViewScope,
  type ViewReference,
} from "@getpaseo/plugin/otto/architectural-views";
import { CreateViewModel } from "./create-model";
import { useViewClient, unwrapView } from "./data";
import { ViewTextField } from "./fields";
import { styles } from "./styles";
function displayName(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
const kinds = ViewKind.options.map((value) => ({
  id: value,
  value,
  label: displayName(value),
}));
function sourceKey(entry: ViewReference) {
  return entry.kind + "/" + entry.id;
}
function SourceItem({
  reference,
  title,
  status,
  checked,
  disabled,
  toggle,
}: {
  reference: ViewReference;
  title: string;
  status: string;
  checked: boolean;
  disabled: boolean;
  toggle(reference: ViewReference): void;
}) {
  const press = useCallback(() => toggle(reference), [reference, toggle]);
  const label = reference.kind === "root" ? displayName(title) : title;
  return (
    <CheckboxRow
      checked={checked}
      disabled={disabled}
      onToggle={press}
      accessibilityLabel={label}
      style={styles.sourceRow}
    >
      <Text style={[styles.text, styles.spacer]} numberOfLines={2}>
        {label}
      </Text>
      <Text style={styles.metadata}>{status === "proposed" ? "Draft" : displayName(status)}</Text>
    </CheckboxRow>
  );
}
export function CreateView({
  scope,
  reference,
  active,
  created,
  close,
}: {
  scope: ViewScope;
  reference?: ViewReference;
  active: boolean;
  created(draft: ViewDraft): void;
  close(): void;
}) {
  const [model] = useState(() => new CreateViewModel(reference)),
    state = useSyncExternalStore(model.subscribe, model.getSnapshot),
    client = useViewClient(scope.hostId);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const search = useCallback((value: string) => {
    setQuery(value);
    setOffset(0);
  }, []);
  useEffect(() => {
    if (active) return model.activate();
  }, [model, active]);
  const sources = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 2000,
    queryKey: [
      "ottoViews",
      scope.hostId,
      scope.target.kind,
      scope.target.id,
      "sources",
      query,
      offset,
    ],
    enabled: active,
    retry: false,
    queryFn: async () => unwrapView(await client.call(readViewSources, { scope, query, offset })),
  });
  const selected = useMemo(() => new Set(state.references.map(sourceKey)), [state.references]);
  const count = useMemo(
    () => (
      <Text style={styles.muted}>
        {selected.size ? `${selected.size} of 32 selected` : "Choose at least one"}
      </Text>
    ),
    [selected.size],
  );
  const previous = useCallback(() => setOffset((value) => Math.max(0, value - 100)), []);
  const next = useCallback(() => {
    if (sources.data?.nextOffset) setOffset(sources.data.nextOffset);
  }, [sources.data]);
  const title = useCallback((value: string) => model.title(value), [model]);
  const kind = useCallback(
    (value: string) => {
      const parsed = ViewKind.safeParse(value);
      if (parsed.success) model.kind(parsed.data);
    },
    [model],
  );
  const toggle = useCallback(
    (entry: ViewReference) => {
      if (selected.has(sourceKey(entry))) model.remove(entry);
      else model.add(entry);
    },
    [model, selected],
  );
  const submit = useCallback(async () => {
    const draft = await model.create(async (input) =>
      unwrapView(await client.call(createViewDraft, { ...input, scope })),
    );
    if (draft) created(draft);
  }, [model, client, scope, created]);
  const locked = state.busy || state.blocked;
  const elsewhere = state.references.filter(
    (entry) =>
      !sources.data?.sources.some((source) => sourceKey(source.reference) === sourceKey(entry)),
  );
  return (
    <View style={styles.page} testID="architectural-view-create">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
        <View style={styles.rowBody}>
          <Text style={styles.title}>New Architectural View</Text>
          <Text style={styles.muted}>
            Start with a draft. You can edit it yourself or open an authoring chat.
          </Text>
        </View>
        <View style={styles.formRow}>
          <View style={styles.titleField}>
            <ViewTextField label="Title" value={state.title} change={title} disabled={locked} />
          </View>
          <View style={styles.diagramField}>
            <SelectField
              label="Diagram"
              placeholder="Choose a diagram"
              emptyText="No diagrams available"
              selectedDisplay={kinds.find((option) => option.value === state.diagramType) ?? null}
              value={state.diagramType}
              options={kinds}
              onChange={kind}
              size="sm"
              disabled={locked}
            />
          </View>
        </View>
        <Field label="Knowledge sources" trailing={count}>
          <SearchField
            value={query}
            onChangeText={search}
            placeholder="Find Knowledge sources"
            clearAccessibilityLabel="Clear source search"
            clearOnEscape
            size="sm"
            fullWidth
          />
        </Field>
        <View style={styles.sourceList}>
          {elsewhere.map((entry) => (
            <SourceItem
              key={sourceKey(entry)}
              reference={entry}
              title={entry.id}
              status="Selected"
              checked
              disabled={locked}
              toggle={toggle}
            />
          ))}
          {sources.data?.sources.map((source) => (
            <SourceItem
              key={sourceKey(source.reference)}
              {...source}
              checked={selected.has(sourceKey(source.reference))}
              disabled={
                locked || (selected.size >= 32 && !selected.has(sourceKey(source.reference)))
              }
              toggle={toggle}
            />
          ))}
          {sources.isFetching ? (
            <LoadingSpinner
              color={styles.spinner.color}
              accessibilityLabel="Loading Knowledge sources"
            />
          ) : null}
          {sources.data?.sources.length === 0 ? (
            <Text style={styles.muted}>No matching Knowledge sources.</Text>
          ) : null}
        </View>
        {offset > 0 || sources.data?.nextOffset ? (
          <View style={styles.row}>
            <Button size="sm" variant="ghost" onPress={previous} disabled={!offset}>
              Previous sources
            </Button>
            <Button size="sm" variant="ghost" onPress={next} disabled={!sources.data?.nextOffset}>
              Next sources
            </Button>
          </View>
        ) : null}
        {sources.error ? <Alert variant="error" description={sources.error.message} /> : null}
      </ScrollView>
      <View style={styles.footer}>
        {state.error ? <Alert variant="error" description={state.error} /> : null}
        {state.blocked ? (
          <Alert
            variant="warning"
            description={`Inspect draft ${model.draftId} in the library before creating another.`}
          />
        ) : null}
        <View style={styles.formActions}>
          <Button variant="ghost" onPress={close} disabled={state.busy}>
            Cancel
          </Button>
          <Button
            variant="default"
            onPress={submit}
            loading={state.busy}
            disabled={!active || locked || !state.title.trim() || !selected.size}
          >
            Create draft
          </Button>
        </View>
      </View>
    </View>
  );
}
