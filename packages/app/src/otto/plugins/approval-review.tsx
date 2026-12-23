import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { usePluginList } from "@/plugins/plugin-list";
import {
  pluginExecutionApprovals,
  type PluginExecutionApprovalRequest,
} from "@/plugins/execution-approval";
import {
  isHostRuntimeConnected,
  useHostRuntimeIsConnected,
  useHostRuntimeStore,
} from "@/runtime/host-runtime";

type Review = readonly PluginExecutionApprovalRequest[];
const NONE: ReadonlySet<number> = new Set();

interface ChoiceProps {
  request: PluginExecutionApprovalRequest;
  displayName?: string;
  checked: boolean;
  disabled: boolean;
  toggle: (id: number, checked: boolean) => void;
}

function PluginChoice({ request, displayName, checked, disabled, toggle }: ChoiceProps) {
  const { id, pluginId } = request;
  const onChange = useCallback((next: boolean) => toggle(id, next), [id, toggle]);
  return (
    <SettingsRow label={pluginId} hint={displayName !== pluginId ? displayName : undefined}>
      <Switch
        value={checked}
        disabled={disabled}
        onValueChange={onChange}
        accessibilityLabel={pluginId}
        testID={`plugin-execution-approval-toggle-${pluginId}`}
      />
    </SettingsRow>
  );
}

function ReviewRows({
  review,
  selected,
  disabled,
  toggle,
}: Pick<ChoiceProps, "disabled" | "toggle"> & { review: Review; selected: ReadonlySet<number> }) {
  const { data } = usePluginList(review[0]!.serverId);
  const names = new Map(data?.map((plugin) => [plugin.id, plugin.name]));
  return (
    <SettingsCard>
      {review.map((request) => (
        <PluginChoice
          key={request.id}
          request={request}
          displayName={names.get(request.pluginId)}
          checked={selected.has(request.id)}
          disabled={disabled}
          toggle={toggle}
        />
      ))}
    </SettingsCard>
  );
}

/** The sheet keeps a single native surface mounted and pins its actions outside the scrolling list. */
export function usePluginApprovalReview(review: Review | undefined, hostIdentity: string) {
  const { t } = useTranslation();
  const runtime = useHostRuntimeStore();
  const serverId = review?.[0]?.serverId ?? "";
  const connected = useHostRuntimeIsConnected(serverId);
  const [choices, setChoices] = useState<{ review: Review; ids: ReadonlySet<number> } | null>(null);
  const selected = connected && choices && choices.review === review ? choices.ids : NONE;
  useEffect(() => {
    if (!connected || !review) setChoices(null);
  }, [connected, review]);
  const toggle = useCallback(
    (id: number, checked: boolean) => {
      if (!review || !connected) return;
      setChoices((previous) => {
        const ids = new Set(previous?.review === review ? previous.ids : NONE);
        if (checked) ids.add(id);
        else ids.delete(id);
        return { review, ids };
      });
    },
    [connected, review],
  );
  const confirm = useCallback(() => {
    if (!review || !selected.size || !isHostRuntimeConnected(runtime.getSnapshot(serverId))) return;
    pluginExecutionApprovals.answerReview(review, selected);
  }, [review, runtime, selected, serverId]);
  const decline = useCallback(() => {
    if (review) pluginExecutionApprovals.answerReview(review, NONE);
  }, [review]);
  if (!review) return null;
  return {
    body: (
      <View testID="plugin-execution-approval-batch" style={styles.body}>
        <Text selectable style={styles.host} testID="plugin-execution-approval-host">
          {t("settings.plugins.clientExecution.hostLabel")} {"\u2014"} {hostIdentity}
        </Text>
        <Text style={styles.description}>
          {t("settings.plugins.clientExecution.reviewDescription")}
        </Text>
        <Text style={styles.description}>{t("settings.plugins.clientExecution.reviewEffect")}</Text>
        {!connected ? (
          <Text style={styles.host}>{t("settings.plugins.states.offlineTitle")}</Text>
        ) : null}
        <ReviewRows review={review} selected={selected} toggle={toggle} disabled={!connected} />
      </View>
    ),
    footer: (
      <View style={styles.actions}>
        <Button
          variant="secondary"
          style={styles.action}
          onPress={decline}
          testID="plugin-execution-approval-block-listed"
        >
          {t("settings.plugins.clientExecution.blockListed")}
        </Button>
        <Button
          variant="default"
          style={styles.action}
          onPress={confirm}
          disabled={!connected || !selected.size}
          testID="plugin-execution-approval-allow-selected"
        >
          {t("settings.plugins.clientExecution.allowSelected", { count: selected.size })}
        </Button>
      </View>
    ),
  };
}

const styles = StyleSheet.create((theme) => ({
  body: { gap: theme.spacing[3] },
  host: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
  },
  description: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.base },
  actions: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  action: { flexGrow: 1, maxWidth: "100%" },
}));
