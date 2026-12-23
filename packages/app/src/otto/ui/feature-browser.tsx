import ChevronRight from "lucide-react-native/icons/chevron-right";
import { PressRow } from "@/components/ui/press-row";
import { useCallback, useState, useMemo, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react-native";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SelectField } from "@/components/ui/select-field";
/** Shared scope control for Otto's global browsers; the normal screen header owns the title. */
export function FeatureScopeSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange(value: string): void;
}) {
  const choices = useMemo(
    () => options.map((option) => ({ ...option, id: option.value })),
    [options],
  );
  const selectedDisplay = useMemo(
    () => choices.find((option) => option.value === value) ?? null,
    [choices, value],
  );
  return (
    <View style={featureBrowserStyles.picker}>
      <SelectField
        label={label}
        value={value}
        selectedDisplay={selectedDisplay}
        options={choices}
        onChange={onChange}
        placeholder={`Choose a ${label.toLowerCase()}`}
        emptyText={`No ${label.toLowerCase()}s available`}
        field={false}
        size="sm"
      />
    </View>
  );
}

export function FeatureEmptyState({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <View style={featureBrowserStyles.empty}>
      <Icon size={26} color={featureBrowserStyles.emptyText.color} strokeWidth={1.6} />
      <Text style={featureBrowserStyles.emptyTitle}>{title}</Text>
      <Text style={featureBrowserStyles.emptyText}>{description}</Text>
      {children}
    </View>
  );
}

// A whole row is a single target. Secondary actions live beside it, never inside it.
export function FeatureListRow({
  label,
  description,
  meta,
  icon: Icon,
  selected,
  onPress,
  disabled,
  accessibilityLabel,
  testID,
}: {
  label: string;
  description?: string;
  meta?: string;
  icon: LucideIcon;
  selected: boolean;
  onPress(): void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const accessibilityState = useMemo(() => ({ selected, disabled }), [selected, disabled]);
  const [hover, setHover] = useState(false);
  const enter = useCallback(() => setHover(true), []);
  const leave = useCallback(() => setHover(false), []);
  const s = featureBrowserStyles;
  return (
    <PressRow
      testID={testID}
      style={[s.row, hover && !disabled && s.over, selected && s.selected]}
      contentStyle={s.rowBody}
      onPointerEnter={enter}
      onPointerLeave={leave}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityLabel ? label : description}
      accessibilityState={accessibilityState}
      disabled={disabled}
      highlightStyle={s.selected}
      onPress={onPress}
    >
      <Icon size={15} color={selected ? s.rowLabel.color : s.meta.color} />
      <View style={s.rowText}>
        <Text numberOfLines={2} style={s.rowLabel}>
          {label}
        </Text>
        {description ? (
          <Text numberOfLines={2} style={s.meta}>
            {description}
          </Text>
        ) : null}
      </View>
      {meta ? (
        <Text style={s.meta} numberOfLines={1}>
          {meta}
        </Text>
      ) : null}
      <ChevronRight size={14} color={s.meta.color} />
    </PressRow>
  );
}
export const featureBrowserStyles = StyleSheet.create((theme) => ({
  toolbar: {
    minHeight: 36,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderBottomWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    gap: theme.spacing[2],
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
  },

  row: { padding: theme.spacing[2], borderRadius: theme.borderRadius.md, minWidth: 0 },
  rowBody: { alignItems: "center", gap: theme.spacing[2] },
  rowText: { flex: 1, minWidth: 0, gap: theme.spacing[1] },
  rowLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  meta: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, maxWidth: "100%" },
  over: { backgroundColor: theme.colors.surfaceSidebarHover },
  selected: { backgroundColor: theme.colors.surfaceSidebarSelected },
  picker: { minWidth: 140, maxWidth: "100%", flexShrink: 1 },
  empty: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "stretch",
    padding: theme.spacing[4],
    gap: theme.spacing[2],
  },
  emptyTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    textAlign: "center",
  },
  emptyText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.55),
    maxWidth: 360,
    textAlign: "center",
  },
  fill: { flex: 1, minWidth: 0, minHeight: 0 },
  push: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flexWrap: "wrap",
    maxWidth: "100%",
  },
  list: { flex: 1, minWidth: 0, minHeight: 0 },
  listBody: { padding: theme.spacing[3], gap: theme.spacing[2], paddingBottom: theme.spacing[6] },
  body: { flexGrow: 1, padding: theme.spacing[4], gap: theme.spacing[3] },
  maxForm: { width: "100%", maxWidth: 760, alignSelf: "center" },
}));
