import type { AgentQueueSnapshot } from "@/agent-queue";

// Never cross an internal message or change which provider receives a prompt.
// Hidden, dispatching rows still count toward the host's admission order.
function editable(queue: AgentQueueSnapshot, index: number) {
  const item = queue.items[index];
  return (
    queue.status === "ready" &&
    !!item &&
    item.state === "queued" &&
    item.sender.kind === "user" &&
    !item.providerSwitch &&
    !queue.busy.has(item.id)
  );
}

export function queueNeighbor(queue: AgentQueueSnapshot, id: string, step: -1 | 1) {
  const index = queue.items.findIndex((item) => item.id === id);
  return editable(queue, index) && editable(queue, index + step)
    ? queue.items[index + step].id
    : null;
}

export function queueBatch(queue: AgentQueueSnapshot): string[] | null {
  return queue.items.length > 1 &&
    queue.items.every(
      (item, index) => editable(queue, index) && !/^\/[^\s/]+(\s|$)/.test(item.text.trim()),
    )
    ? queue.items.map((item) => item.id)
    : null;
}
