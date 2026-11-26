import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useSessionStore } from "@/stores/session-store";
import { formatTokenCount } from "@/components/context-window-meter.utils";
import { useContextUsageDetails } from "./context-usage-query";
import { contextUsageProgressColor } from "./context-usage-color";
import {
  contextUsageView,
  type ContextWindowSummary,
  type ContextUsageView,
} from "./context-usage-model";

interface ContextUsageDetailsProps {
  serverId: string;
  agentId: string;
  context: ContextWindowSummary | null;
  sessionCost: string | null;
  showTitle: boolean;
}

function TokenRow({
  name,
  tokens,
  max,
  showShare = true,
}: {
  name: string;
  tokens: number;
  max?: number;
  showShare?: boolean;
}) {
  const percentage = max !== undefined && max > 0 ? (tokens / max) * 100 : null;
  let share: string | null = null;
  if (percentage !== null && showShare)
    share = `${percentage < 1 && percentage > 0 ? "<1" : Math.round(percentage)}%`;
  return (
    <View style={styles.row}>
      <Text style={styles.name}>{name}</Text>
      <Text style={styles.count}>{formatTokenCount(tokens)}</Text>
      {max !== undefined ? <Text style={styles.share}>{share}</Text> : null}
    </View>
  );
}

function ContextSummary({ view, showTitle }: { view: ContextUsageView; showTitle: boolean }) {
  const { t } = useTranslation();
  const { used, max, percentage, estimated } = view;
  const accessibilityValue = useMemo(
    () => ({
      min: 0,
      max,
      now: max !== undefined && used !== undefined ? Math.min(used, max) : undefined,
      text: `${Math.round(percentage ?? 0)}% used${estimated ? ", estimated" : ""}`,
    }),
    [used, max, percentage, estimated],
  );
  let detail = t("contextWindow.noData");
  if (used !== undefined)
    detail = `${formatTokenCount(used)} tokens${estimated ? " (estimated)" : ""}`;
  if (percentage !== null)
    detail =
      t("contextWindow.tokens", {
        used: formatTokenCount(used!),
        max: formatTokenCount(max!),
      }) + (estimated ? " (estimated)" : "");
  return (
    <View style={styles.section}>
      {showTitle ? <Text style={styles.title}>{t("contextWindow.title")}</Text> : null}
      {percentage !== null ? (
        <View
          testID="context-window-progress"
          accessibilityRole="progressbar"
          accessibilityLabel="Context window usage"
          accessibilityValue={accessibilityValue}
          aria-valuemin={accessibilityValue.min}
          aria-valuemax={accessibilityValue.max}
          aria-valuenow={accessibilityValue.now}
          aria-valuetext={accessibilityValue.text}
          style={styles.track}
        >
          <View testID="context-window-progress-fill" style={styles.fill(percentage)} />
        </View>
      ) : null}
      <Text style={styles.detail}>{detail}</Text>
    </View>
  );
}

function ContextBreakdown({ view }: { view: ContextUsageView }) {
  const { max, categories, reserved, deferred } = view;
  if (!view.hasBreakdown) return null;
  return (
    <View style={styles.section} testID="context-usage-categories">
      <View style={styles.heading}>
        <Text style={styles.title}>Context breakdown</Text>
        {view.categoriesEstimated ? <Text style={styles.detail}>Estimated</Text> : null}
      </View>
      {categories.map((row) => (
        <TokenRow key={row.name} name={row.name} tokens={row.tokens} max={max} />
      ))}
      {reserved.map((row) => (
        <TokenRow key={row.name} name={row.name} tokens={row.tokens} max={max} />
      ))}
      {deferred.length > 0 ? (
        <>
          <Text style={styles.detail}>Deferred tools</Text>
          {deferred.map((row) => (
            <TokenRow
              key={row.name}
              name={row.name}
              tokens={row.tokens}
              max={max}
              showShare={false}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

function ContextReadStatus({
  supported,
  connected,
  query,
}: ReturnType<typeof useContextUsageDetails>) {
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  if (!supported || !connected) return null;
  if (query.error)
    return (
      <View style={styles.section}>
        <Text style={styles.detail}>Context details unavailable.</Text>
        <Button variant="ghost" size="xs" onPress={retry} disabled={query.isFetching}>
          Retry context details
        </Button>
      </View>
    );
  if (query.isPending) return <Text style={styles.detail}>Loading context details...</Text>;
  return null;
}

export function ContextUsageDetails({
  serverId,
  agentId,
  context,
  sessionCost,
  showTitle,
}: ContextUsageDetailsProps) {
  const { t } = useTranslation();
  const read = useContextUsageDetails(serverId, agentId);
  const observed = useSessionStore(
    (state) =>
      (
        state.sessions[serverId]?.agents.get(agentId) ??
        state.sessions[serverId]?.agentDetails.get(agentId)
      )?.lastUsage,
  );
  const report =
    read.supported && read.connected && !read.query.error ? read.query.data : undefined;
  const view = contextUsageView(report, context, observed);
  return (
    <View style={styles.content}>
      <ContextSummary view={view} showTitle={showTitle} />
      <ContextBreakdown view={view} />
      <ContextReadStatus supported={read.supported} connected={read.connected} query={read.query} />
      {sessionCost ? (
        <Text style={styles.detail}>{t("contextWindow.sessionCost", { cost: sessionCost })}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  content: { gap: theme.spacing[3], minWidth: 0 },
  section: { gap: theme.spacing[1.5], minWidth: 0 },
  row: { flexDirection: "row", alignItems: "baseline", gap: theme.spacing[2] },
  heading: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: theme.spacing[2],
  },
  name: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    flex: 1,
    flexShrink: 1,
  },
  count: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
    textAlign: "right",
    flexShrink: 0,
  },
  share: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
    textAlign: "right",
    width: 36,
    flexShrink: 0,
  },
  title: { color: theme.colors.foreground, fontSize: theme.fontSize.base, flexShrink: 1 },
  detail: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, flexShrink: 1 },
  track: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: theme.colors.surface3,
    marginVertical: theme.spacing[1],
  },
  fill: (percentage: number) => ({
    height: "100%",
    width: `${Math.max(0, Math.min(100, percentage))}%`,
    backgroundColor: contextUsageProgressColor(percentage, theme.colors),
  }),
}));
