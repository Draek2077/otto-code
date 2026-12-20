import type { ComposerAttachment } from "@/attachments/types";
import type { MessageSubmissionWriter } from "@/composer/actions";
import type { QueueWriter, QueuedComposerMessage } from "./local-queue";
import type { SessionState } from "@/stores/session-store";

export function moveQueuedMessage(queue: QueueWriter, agentId: string, id: string, step: -1 | 1) {
  queue.write((previous) => {
    const items = previous.get(agentId);
    if (!items) return previous;
    const from = items.findIndex((item) => item.id === id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= items.length) return previous;
    const next = items.slice();
    [next[from], next[to]] = [next[to], next[from]];
    return new Map(previous).set(agentId, next);
  });
}

export function queueCompactionActive(
  session: Pick<SessionState, "agentStreamHead" | "agentStreamTail"> | undefined,
  agentId: string,
) {
  if (!session) return false;
  for (const stream of [session.agentStreamHead, session.agentStreamTail]) {
    if (
      stream.get(agentId)?.some((item) => item.kind === "compaction" && item.status === "loading")
    )
      return true;
  }
  return false;
}

export type QueueSubmit = (
  text: string,
  attachments: ComposerAttachment[],
  origin: "user",
  submission: MessageSubmissionWriter,
) => Promise<void>;

export async function sendAllQueuedMessages({
  queue,
  agentId,
  items,
  submission,
  submit,
}: {
  queue: QueueWriter;
  agentId: string;
  items: readonly QueuedComposerMessage[];
  submission: MessageSubmissionWriter;
  submit: QueueSubmit;
}) {
  if (items.length < 2) return;
  // Claim the entire ordered snapshot in one synchronous store update. A drain,
  // edit, reorder or second click that already changed this chat wins.
  let claimed = false;
  queue.write((previous) => {
    if (previous.get(agentId) !== items) return previous;
    claimed = true;
    return new Map(previous).set(agentId, []);
  });
  if (!claimed) return;
  let acknowledged = false;
  try {
    await submit(
      items
        .map((item) => item.text.trim())
        .filter(Boolean)
        .join("\n\n"),
      items.flatMap((item) => item.attachments),
      "user",
      {
        ...submission,
        accept(agent, id) {
          acknowledged = true;
          submission.accept(agent, id);
        },
        reject(agent, id) {
          const outcome = submission.reject(agent, id);
          acknowledged ||= outcome === "accepted";
          return outcome;
        },
      },
    );
  } catch (error) {
    // The prompt can be acknowledged before an RPC error or a post-send
    // callback failure. Don't put an acknowledged prompt back in the drain.
    if (!acknowledged) {
      queue.write((previous) => {
        const current = previous.get(agentId);
        if (!current) return previous;
        const ids = new Set(current.map((item) => item.id));
        const missing = items.filter((item) => !ids.has(item.id));
        return new Map(previous).set(agentId, [...missing, ...current]);
      });
    }
    throw error;
  }
}
