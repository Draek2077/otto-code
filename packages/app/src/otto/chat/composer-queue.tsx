import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import ArrowUpFromLine from "lucide-react-native/icons/arrow-up-from-line";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronUp from "lucide-react-native/icons/chevron-up";
import Paperclip from "lucide-react-native/icons/paperclip";
import Pencil from "lucide-react-native/icons/pencil";
import type { AgentQueueModel, AgentQueueSnapshot } from "@/agent-queue";
import { queueBatch, queueNeighbor } from "./host-queue";
import type { QueueWriter, QueuedComposerMessage } from "./local-queue";
import type { SendBehavior } from "@/composer/input/state";
import { resolveSubmitAccessibilityLabel } from "@/composer/input/labels";
import { createMessageSubmissionWriter } from "@/composer/submission/writer";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { useSessionStore } from "@/stores/session-store";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import {
  moveQueuedMessage,
  queueCompactionActive,
  sendAllQueuedMessages,
  type QueueSubmit,
} from "./queue-actions";

const VISIBLE_ROWS = 5;
const Earlier = withUnistyles(ChevronUp);
const Later = withUnistyles(ChevronDown);
const SendAll = withUnistyles(ArrowUpFromLine);
const Edit = withUnistyles(Pencil);
const Send = withUnistyles(ArrowUp);
const Attachment = withUnistyles(Paperclip);
const foreground = (theme: Theme) => ({ color: theme.colors.foreground });
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const accent = (theme: Theme) => ({ color: theme.colors.accent });
const onAccent = (theme: Theme) => ({ color: theme.colors.accentForeground });
const interrupt = (theme: Theme) => ({ color: theme.colors.destructive });
const steer = (theme: Theme) => ({ color: theme.colors.statusWarning });
const upHit = { top: 4, left: 4, right: 4 };
const downHit = { bottom: 4, left: 4, right: 4 };

interface QueueProps {
  agentId: string;
  serverId: string;
  items: readonly QueuedComposerMessage[];
  queue: QueueWriter;
  onEdit: (id: string) => void;
  onSendNow: (id: string) => void;
  submit: QueueSubmit;
  onError: (message: string | null) => void;
  running: boolean;
  behavior: SendBehavior;
  canSend: boolean;
  canEdit: boolean;
}

function Action({
  label,
  onPress,
  kind,
  disabled = false,
  children,
}: {
  label: string;
  onPress: () => void;
  kind?: "earlier" | "later" | "send";
  disabled?: boolean;
  children: ReactNode;
}) {
  const move = kind === "earlier" || kind === "later";
  const state = useMemo(() => ({ disabled }), [disabled]);
  const hitSlop = kind === "earlier" ? upHit : downHit;
  return (
    <Tooltip>
      <TooltipTrigger
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={state}
        onPress={onPress}
        disabled={disabled}
        hitSlop={move ? hitSlop : undefined}
        style={[
          styles.action,
          move && styles.move,
          kind === "send" && styles.send,
          disabled && styles.disabled,
        ]}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={kind === "later" ? "bottom" : "top"} align="center" offset={8}>
        <Text style={styles.tooltip}>{label}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

interface PersistentQueue {
  model: AgentQueueModel;
  queue: AgentQueueSnapshot;
  onChanged: () => void;
  onError: (error: unknown) => void;
}

export function HostQueueMoves({
  id,
  model,
  queue,
  onChanged,
  onError,
}: PersistentQueue & { id: string }) {
  const { t } = useTranslation();
  const previous = queueNeighbor(queue, id, -1);
  const next = queueNeighbor(queue, id, 1);
  const move = useCallback(
    async (step: -1 | 1, neighbor: string | null) => {
      if (!neighbor) return;
      try {
        if (!(await model.move(id, step, neighbor))?.moved) onChanged();
      } catch (error) {
        onError(error);
      }
    },
    [id, model, onChanged, onError],
  );
  const up = useCallback(() => void move(-1, previous), [move, previous]);
  const down = useCallback(() => void move(1, next), [move, next]);
  return (
    <View style={styles.moves}>
      <Action
        label={t("composer.attachments.moveQueuedMessageUp")}
        onPress={up}
        kind="earlier"
        disabled={!previous}
      >
        <Earlier size={ICON_SIZE.xs} uniProps={foreground} />
      </Action>
      <Action
        label={t("composer.attachments.moveQueuedMessageDown")}
        onPress={down}
        kind="later"
        disabled={!next}
      >
        <Later size={ICON_SIZE.xs} uniProps={foreground} />
      </Action>
    </View>
  );
}

export function HostQueueSendAll({
  model,
  queue,
  onChanged,
  onError,
  onMessageSent,
  behavior,
  serverId,
  agentId,
}: PersistentQueue & {
  onMessageSent?: () => void;
  behavior: SendBehavior;
  serverId: string;
  agentId: string;
}) {
  const { t } = useTranslation();
  const compacting = useSessionStore((state) =>
    queueCompactionActive(state.sessions[serverId], agentId),
  );
  const ids = useMemo(() => queueBatch(queue), [queue]);
  const send = useCallback(async () => {
    if (!ids || compacting) return;
    try {
      const result = await model.sendAll(ids, behavior === "interrupt" ? "interrupt" : "steer");
      if (result?.sent) onMessageSent?.();
      else onChanged();
    } catch (error) {
      onError(error);
    }
  }, [behavior, compacting, ids, model, onChanged, onError, onMessageSent]);
  if (!ids || compacting) return null;
  const label = t("composer.attachments.sendAllQueuedMessages") + " (" + ids.length + ")";
  return (
    <Action label={label} onPress={send}>
      <SendAll size={ICON_SIZE.sm} uniProps={behavior === "interrupt" ? interrupt : steer} />
    </Action>
  );
}

function QueueRow({
  item,
  queue,
  agentId,
  index,
  count,
  onEdit,
  onSendNow,
  canEdit,
  canSend,
  sendAll,
  sendAllLabel,
  sendAllColor,
}: Pick<QueueProps, "queue" | "agentId" | "onEdit" | "onSendNow" | "canEdit" | "canSend"> & {
  item: QueuedComposerMessage;
  index: number;
  count: number;
  sendAll: () => void;
  sendAllLabel: string;
  sendAllColor: typeof accent;
}) {
  const { t } = useTranslation();
  const { id, attachments } = item;
  const up = useCallback(() => moveQueuedMessage(queue, agentId, id, -1), [queue, agentId, id]);
  const down = useCallback(() => moveQueuedMessage(queue, agentId, id, 1), [queue, agentId, id]);
  const edit = useCallback(() => onEdit(id), [onEdit, id]);
  const send = useCallback(() => onSendNow(id), [onSendNow, id]);
  return (
    <View style={styles.row} testID="composer-queue-row">
      {count > 1 && (
        <View style={styles.moves}>
          <Action
            label={t("composer.attachments.moveQueuedMessageUp")}
            onPress={up}
            kind="earlier"
            disabled={!canEdit || index === 0}
          >
            <Earlier size={ICON_SIZE.xs} uniProps={foreground} />
          </Action>
          <Action
            label={t("composer.attachments.moveQueuedMessageDown")}
            onPress={down}
            kind="later"
            disabled={!canEdit || index === count - 1}
          >
            <Later size={ICON_SIZE.xs} uniProps={foreground} />
          </Action>
        </View>
      )}
      {attachments.length > 0 && (
        <View
          style={styles.attachments}
          accessible
          accessibilityLabel={t("composer.attachments.queuedAttachments", {
            count: attachments.length,
          })}
        >
          <Attachment size={ICON_SIZE.xs} uniProps={muted} />
          <Text style={styles.count}>{attachments.length}</Text>
        </View>
      )}
      <Text style={styles.text} numberOfLines={2} ellipsizeMode="tail">
        {item.text}
      </Text>
      <Action
        label={t("composer.attachments.editQueuedMessage")}
        onPress={edit}
        disabled={!canEdit}
      >
        <Edit size={ICON_SIZE.sm} uniProps={foreground} />
      </Action>
      {canSend && index === 0 && count > 1 && (
        <Action label={sendAllLabel} onPress={sendAll}>
          <SendAll size={ICON_SIZE.sm} uniProps={sendAllColor} />
        </Action>
      )}
      {canSend && (
        <Action label={t("composer.attachments.sendQueuedMessageNow")} onPress={send} kind="send">
          <Send size={ICON_SIZE.sm} uniProps={onAccent} />
        </Action>
      )}
    </View>
  );
}

export const ComposerQueue = memo(function ComposerQueue({
  agentId,
  serverId,
  items,
  queue,
  onEdit,
  onSendNow,
  submit,
  onError,
  running,
  behavior,
  canSend,
  canEdit,
}: QueueProps) {
  const { t } = useTranslation();
  const compacting = useSessionStore(
    (state) =>
      running && items.length > 0 && queueCompactionActive(state.sessions[serverId], agentId),
  );
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const sendAll = useCallback(async () => {
    if (!active.current || pending || !canSend || compacting) return;
    setPending(true);
    onError(null);
    try {
      await sendAllQueuedMessages({
        agentId,
        items,
        queue,
        submit,
        submission: createMessageSubmissionWriter(serverId),
      });
    } catch (error) {
      if (active.current)
        onError(error instanceof Error ? error.message : t("composer.errors.failedToSend"));
    } finally {
      if (active.current) setPending(false);
    }
  }, [agentId, items, queue, submit, serverId, onError, canSend, pending, compacting, t]);
  if (!items.length) return null;
  const action = resolveSubmitAccessibilityLabel({
    submitButtonAccessibilityLabel: undefined,
    canPressLoadingButton: false,
    defaultActionQueues: false,
    defaultSendBehavior: behavior,
    isAgentRunning: running,
    t,
  });
  const label = t("composer.attachments.sendAllQueuedMessages") + " (" + items.length + ")";
  const activeColor = behavior === "steer" ? steer : interrupt;
  return (
    <View style={styles.track}>
      {items.slice(0, VISIBLE_ROWS).map((item, index) => (
        <QueueRow
          key={item.id}
          item={item}
          index={index}
          count={items.length}
          queue={queue}
          agentId={agentId}
          onEdit={onEdit}
          onSendNow={onSendNow}
          canSend={canSend && !compacting && !pending}
          canEdit={canEdit}
          sendAll={sendAll}
          sendAllLabel={running ? label + " · " + action : label}
          sendAllColor={running ? activeColor : accent}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  track: { gap: theme.spacing[1] },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    gap: theme.spacing[2],
  },
  text: { flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: theme.fontSize.base },
  attachments: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
  count: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  moves: { gap: 2 },
  move: { width: 24, height: 15, borderRadius: theme.borderRadius.base },
  action: {
    width: 32,
    height: 32,
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface2,
  },
  send: { backgroundColor: theme.colors.accent },
  disabled: { opacity: 0.4 },
  tooltip: { color: theme.colors.popoverForeground, fontSize: theme.fontSize.base },
}));
