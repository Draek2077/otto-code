// COMPAT(agentMessageQueue): added in v0.10.0, review after 2027-06-19.
// Older Otto hosts have no durable queue. Keep ownership local until each
// pending message is sent, edited or removed, across tab changes.
import type { ComposerAttachment, UserComposerAttachment } from "@/attachments/types";
import { userAttachmentsOnly } from "@/attachments/workspace-attachment-utils";
import { generateMessageId } from "@/types/stream";
import { i18n } from "@/i18n/i18next";
import { dispatchComposerAgentMessage } from "@/composer/actions";
import { resolveComposerAttachmentSubmitFormat } from "@/composer/attachments/submit";
import { createMessageSubmissionWriter } from "@/composer/submission/writer";
import { selectAgentTurnPresentation, useSessionStore } from "@/stores/session-store";

export interface QueuedComposerMessage {
  id: string;
  text: string;
  attachments: ComposerAttachment[];
}

export interface QueueWriter {
  read: (agentId: string) => QueuedComposerMessage[];
  write: (
    updater: (prev: Map<string, QueuedComposerMessage[]>) => Map<string, QueuedComposerMessage[]>,
  ) => void;
}

export interface QueueComposerMessageInput {
  agentId: string;
  text: string;
  attachments: ComposerAttachment[];
  queue: QueueWriter;
}

export interface QueueComposerMessageResult {
  queued: QueuedComposerMessage | null;
}

export function queueComposerMessage(input: QueueComposerMessageInput): QueueComposerMessageResult {
  const trimmed = input.text.trim();
  if (!trimmed && input.attachments.length === 0) {
    return { queued: null };
  }
  const item: QueuedComposerMessage = {
    id: generateMessageId(),
    text: trimmed,
    attachments: input.attachments,
  };
  input.queue.write((prev) => {
    const next = new Map(prev);
    next.set(input.agentId, [...(prev.get(input.agentId) ?? []), item]);
    return next;
  });
  return { queued: item };
}

export interface EditQueuedComposerMessageInput {
  agentId: string;
  messageId: string;
  queue: QueueWriter;
}

export interface EditQueuedComposerMessageResult {
  text: string;
  attachments: UserComposerAttachment[];
}

export function editQueuedComposerMessage(
  input: EditQueuedComposerMessageInput,
): EditQueuedComposerMessageResult | null {
  const item = input.queue.read(input.agentId).find((q) => q.id === input.messageId);
  if (!item) return null;
  input.queue.write((prev) => {
    const next = new Map(prev);
    next.set(
      input.agentId,
      (prev.get(input.agentId) ?? []).filter((q) => q.id !== input.messageId),
    );
    return next;
  });
  return {
    text: item.text,
    attachments: userAttachmentsOnly(item.attachments),
  };
}

export interface SendQueuedComposerMessageNowInput {
  agentId: string;
  messageId: string;
  queue: QueueWriter;
  submitMessage: (input: { text: string; attachments: ComposerAttachment[] }) => Promise<void>;
  failedToSendMessage?: string;
}

export type SendQueuedComposerMessageNowResult =
  | { status: "missing" }
  | { status: "submitted" }
  | { status: "failed"; errorMessage: string };

export async function sendQueuedComposerMessageNow(
  input: SendQueuedComposerMessageNowInput,
): Promise<SendQueuedComposerMessageNowResult> {
  const item = input.queue.read(input.agentId).find((q) => q.id === input.messageId);
  if (!item) return { status: "missing" };
  input.queue.write((prev) => {
    const next = new Map(prev);
    next.set(
      input.agentId,
      (prev.get(input.agentId) ?? []).filter((q) => q.id !== input.messageId),
    );
    return next;
  });
  try {
    await input.submitMessage({ text: item.text, attachments: item.attachments });
    return { status: "submitted" };
  } catch (error) {
    input.queue.write((prev) => {
      const next = new Map(prev);
      next.set(input.agentId, [item, ...(prev.get(input.agentId) ?? [])]);
      return next;
    });
    return {
      status: "failed",
      errorMessage:
        error instanceof Error
          ? error.message
          : (input.failedToSendMessage ?? i18n.t("composer.errors.failedToSend")),
    };
  }
}

// Subscribe only while a legacy queue has rows. Draining depends on an
// observed active -> idle transition for this exact host and chat, not UI focus.
const watches = new Map<string, () => void>();
export function createLocalQueueWriter(serverId: string, agentId: string): QueueWriter {
  const key = JSON.stringify([serverId, agentId]);
  const writer: QueueWriter = {
    read: (id) => useSessionStore.getState().sessions[serverId]?.queuedMessages.get(id) ?? [],
    write(update) {
      useSessionStore.setState((prev) => {
        const session = prev.sessions[serverId];
        if (!session) return prev;
        const queuedMessages = update(session.queuedMessages);
        if (queuedMessages === session.queuedMessages) return prev;
        return { sessions: { ...prev.sessions, [serverId]: { ...session, queuedMessages } } };
      });
      if (!writer.read(agentId).length || watches.has(key)) return;
      const stop = useSessionStore.subscribe((next, prev) => {
        const session = next.sessions[serverId];
        const before = prev.sessions[serverId];
        if (session === before) return;
        const first = session?.queuedMessages.get(agentId)?.[0];
        if (!first || !session) {
          watches.delete(key);
          stop();
          return;
        }
        if (
          !session.client ||
          session.client !== before?.client ||
          !session.agents.has(agentId) ||
          session.initializingAgents.get(agentId) ||
          !selectAgentTurnPresentation(before, agentId).isActive ||
          selectAgentTurnPresentation(session, agentId).isActive
        )
          return;
        const client = session.client;
        void sendQueuedComposerMessageNow({
          queue: writer,
          agentId,
          messageId: first.id,
          submitMessage: ({ text, attachments }) =>
            dispatchComposerAgentMessage({
              client,
              agentId,
              text,
              attachments,
              attachmentSubmitFormat: resolveComposerAttachmentSubmitFormat({
                supportsForgeAttachments: session.serverInfo?.features?.forgeSearch === true,
              }),
              submission: createMessageSubmissionWriter(serverId),
              activeTurnBehavior: "steer",
            }),
        });
      });
      watches.set(key, stop);
    },
  };
  return writer;
}
