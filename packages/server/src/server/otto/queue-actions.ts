import type { PersistedQueuedMessage } from "../agent/agent-messages/store.js";

export interface QueueMove {
  messageId: string;
  expectedNeighborId: string;
  step: -1 | 1;
}

type Entry = Pick<
  PersistedQueuedMessage,
  "id" | "source" | "urgency" | "providerSwitch" | "sessionMode"
> & {
  state: string;
};

function editable(item: Entry) {
  return item.state === "queued" && !item.source && !item.providerSwitch && item.urgency === null;
}

/** Validate the durable order in the same transaction that changes it. */
export function queueMovePair<T extends Entry>(
  items: readonly T[],
  move: QueueMove,
): [T, T] | null {
  if (items.some((item) => !editable(item))) return null;
  const index = items.findIndex((item) => item.id === move.messageId);
  const item = items[index];
  const neighbor = items[index + move.step];
  if (!item || !neighbor || neighbor.id !== move.expectedNeighborId) return null;
  if (item.sessionMode !== neighbor.sessionMode) return null;
  return [item, neighbor];
}

export function matchesUserQueue(items: readonly Entry[], ids: readonly string[]) {
  return (
    items.length > 0 &&
    items.length === ids.length &&
    items.every(
      (item, index) =>
        editable(item) && item.id === ids[index] && item.sessionMode === items[0]!.sessionMode,
    )
  );
}

export function combinedQueueText(items: readonly { text: string }[]) {
  return items
    .map((item) => item.text)
    .filter((text) => text.length > 0)
    .join("\n\n");
}
