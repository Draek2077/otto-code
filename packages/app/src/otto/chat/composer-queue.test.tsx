/** @vitest-environment jsdom */
import React, { useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import {
  editQueuedComposerMessage,
  sendQueuedComposerMessageNow,
  queueComposerMessage,
  type QueueWriter,
  type QueuedComposerMessage,
} from "./local-queue";
import { dispatchComposerAgentMessage, type MessageSubmissionWriter } from "@/composer/actions";
import type { ComposerAttachment } from "@/attachments/types";
import { ComposerQueue } from "./composer-queue";
import { moveQueuedMessage, sendAllQueuedMessages, type QueueSubmit } from "./queue-actions";

void i18n;
const f = vi.hoisted(() => ({
  head: new Map(),
  tail: new Map(),
  reject: vi.fn(),
  accept: vi.fn(),
  begin: vi.fn(),
}));
vi.mock("@/stores/session-store", () => {
  const getState = () => ({
    sessions: {
      host: {
        agentStreamHead: f.head,
        agentStreamTail: f.tail,
        queuedMessages: new Map(),
      },
    },
  });
  return {
    useSessionStore: Object.assign((select: (state: unknown) => unknown) => select(getState()), {
      getState,
    }),
  };
});
vi.mock("@/composer/submission/writer", () => ({
  createMessageSubmissionWriter: () => ({ begin: f.begin, accept: f.accept, reject: f.reject }),
}));
vi.mock("lucide-react-native", async (original) => ({
  ...(await original<typeof import("lucide-react-native")>()),
  ArrowUpFromLine: () => null,
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  f.reject.mockReturnValue("rejected");
});
afterEach(() => {
  cleanup();
  f.head.clear();
  f.tail.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const image: ComposerAttachment = {
  kind: "image",
  metadata: {
    id: "image",
    mimeType: "image/png",
    storageType: "web-indexeddb",
    storageKey: "fixture",
    byteSize: 12,
    fileName: "image.png",
    createdAt: 0,
  },
};
const comment: ComposerAttachment = {
  kind: "editor_context",
  id: "review",
  file: "fixture.ts",
  range: null,
  excerpt: "review",
  note: "note",
  locator: "source",
};

function rows(n: number): QueuedComposerMessage[] {
  return Array.from({ length: n }, (_, index) => ({
    id: String(index + 1),
    text: "Message " + (index + 1),
    attachments: [],
  }));
}
function fixture(items: QueuedComposerMessage[]) {
  const unrelated = rows(2);
  let state = new Map([
    ["chat", items],
    ["other", unrelated],
  ]);
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const queue: QueueWriter = {
    read: (id) => state.get(id) ?? [],
    write: (update) => {
      const next = update(state);
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
  };
  const current = () => queue.read("chat");
  const ids = () => current().map((item) => item.id);
  const submit = vi.fn<QueueSubmit>().mockResolvedValue(undefined);
  const single = vi.fn().mockResolvedValue(undefined);
  const onError = vi.fn();
  const draft = vi.fn();
  const edit = (messageId: string) => {
    const result = editQueuedComposerMessage({ queue, agentId: "chat", messageId });
    if (result) draft(result);
  };
  const sendNow = (messageId: string) =>
    void sendQueuedComposerMessageNow({ queue, agentId: "chat", messageId, submitMessage: single });
  const handlers = { queue, onEdit: edit, onSendNow: sendNow, onError, submit };
  function Track({
    running = true,
    behavior = "queue",
    canSend = true,
    canEdit = true,
  }: {
    running?: boolean;
    behavior?: "queue" | "interrupt" | "steer";
    canSend?: boolean;
    canEdit?: boolean;
  }) {
    const entries = useSyncExternalStore(subscribe, current);
    return (
      <ComposerQueue
        serverId="host"
        agentId="chat"
        {...handlers}
        items={entries}
        running={running}
        behavior={behavior}
        canEdit={canEdit}
        canSend={canSend}
      />
    );
  }
  return { Track, queue, submit, draft, onError, single, current, ids, unrelated };
}

const visible = () => screen.queryAllByTestId("composer-queue-row");
const action = (index: number, name: string | RegExp) =>
  within(visible()[index]).getByRole("button", { name });
const earlier = "Move queued message earlier";
const later = "Move queued message later";
const edit = "Edit queued message";
const now = "Send queued message now";
const all = /^Send all/;

it("limits the visible head, moves through the fifth row, and reveals overflow after edit and Send now", async () => {
  const original = rows(7);
  original[0].attachments = [image, comment];
  const { Track, ids, draft, single, queue, unrelated } = fixture(original);
  render(<Track />);
  expect(visible()).toHaveLength(5);
  expect(screen.queryByText("Message 6")).toBeNull();
  expect(screen.getAllByRole("button", { name: all })).toHaveLength(1);
  expect(action(0, earlier).getAttribute("aria-disabled")).toBe("true");
  expect(action(4, later).getAttribute("aria-disabled")).not.toBe("true");
  const badge = screen.getByLabelText("2 attachments");
  expect(
    action(0, earlier).compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(action(0, earlier));
  expect(ids()).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  fireEvent.click(action(4, later));
  expect(ids()).toEqual(["1", "2", "3", "4", "6", "5", "7"]);
  expect(screen.queryByText("Message 5")).toBeNull();
  fireEvent.click(action(4, earlier));
  expect(ids()).toEqual(["1", "2", "3", "6", "4", "5", "7"]);
  fireEvent.click(action(0, edit));
  expect(draft).toHaveBeenCalledExactlyOnceWith({ text: "Message 1", attachments: [image] });
  expect(screen.getByText("Message 5")).toBeTruthy();
  await act(async () => {
    fireEvent.click(action(1, now));
  });
  expect(single).toHaveBeenCalledExactlyOnceWith({ text: "Message 3", attachments: [] });
  expect(ids()).toEqual(["2", "6", "4", "5", "7"]);
  expect(action(4, later).getAttribute("aria-disabled")).toBe("true");
  expect(queue.read("other")).toBe(unrelated);
  expect(original.map((item) => item.id)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
});

it("keeps one-row actions and removes all queue chrome when empty", () => {
  const { Track } = fixture(rows(1));
  render(<Track />);
  expect(screen.queryByRole("button", { name: all })).toBeNull();
  expect(screen.queryByRole("button", { name: earlier })).toBeNull();
  expect(action(0, now)).toBeTruthy();
  fireEvent.click(action(0, edit));
  expect(visible()).toHaveLength(0);
});

it("submits one ordered batch including offscreen text, workspace context and attachment-only rows", async () => {
  const items = rows(7);
  items[0].text = "   ";
  items[0].attachments = [image];
  items[5].text = "  sixth ";
  items[5].attachments = [comment];
  const { Track, submit, current, draft, single } = fixture(items);
  render(<Track />);
  fireEvent.click(action(4, later));
  await act(async () => {
    fireEvent.click(action(0, /^Send all \(7\).*interrupt/));
  });
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    "Message 2\n\nMessage 3\n\nMessage 4\n\nsixth\n\nMessage 5\n\nMessage 7",
    [image, comment],
    "user",
    expect.objectContaining({ reject: expect.any(Function) }),
  );
  expect(current()).toEqual([]);
  expect(visible()).toHaveLength(0);
  expect(single).not.toHaveBeenCalled();
  expect(draft).not.toHaveBeenCalled();
});

it("merges attachment-only entries without injecting text", async () => {
  const items = rows(2);
  items[0] = { ...items[0], text: "", attachments: [comment] };
  items[1] = { ...items[1], text: "", attachments: [image] };
  const { Track, submit } = fixture(items);
  render(<Track running={false} />);
  await act(async () => {
    fireEvent.click(action(0, all));
  });
  expect(submit).toHaveBeenCalledExactlyOnceWith("", [comment, image], "user", expect.any(Object));
});

it("does not restore an accepted batch when a post-send callback throws", async () => {
  const { Track, submit, current } = fixture(rows(2));
  submit.mockImplementation(async (_text, _attachments, _origin, submission) => {
    submission.accept("chat", "id");
    throw new Error("Post-send failure");
  });
  render(<Track />);
  await act(async () => {
    fireEvent.click(action(0, all));
  });
  expect(f.accept).toHaveBeenCalledWith("chat", "id");
  expect(current()).toEqual([]);
});

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

it("uses live positions, skips stale moves and refuses a stale batch after an idle drain takes the head", async () => {
  const initial = rows(3);
  const { queue, ids, current, submit } = fixture(initial);
  moveQueuedMessage(queue, "chat", "1", 1);
  moveQueuedMessage(queue, "chat", "1", 1);
  expect(ids()).toEqual(["2", "3", "1"]);
  const before = current();
  moveQueuedMessage(queue, "chat", "missing", -1);
  moveQueuedMessage(queue, "chat", "1", 1);
  expect(current()).toBe(before);
  const drain = deferred();
  const draining = sendQueuedComposerMessageNow({
    queue,
    agentId: "chat",
    messageId: "2",
    submitMessage: () => drain.promise,
  });
  expect(ids()).toEqual(["3", "1"]);
  const submission: MessageSubmissionWriter = {
    begin: f.begin,
    accept: f.accept,
    reject: f.reject,
  };
  await sendAllQueuedMessages({ queue, agentId: "chat", items: before, submission, submit });
  expect(submit).not.toHaveBeenCalled();
  drain.resolve();
  await draining;
  expect(ids()).toEqual(["3", "1"]);
});

it("claims a batch only once and leaves entries queued while the request was pending", async () => {
  const original = rows(6);
  const { queue, submit, current } = fixture(original);
  const send = deferred();
  submit.mockImplementation(() => send.promise);
  const batch = {
    queue,
    agentId: "chat",
    items: original,
    submission: { begin: f.begin, accept: f.accept, reject: f.reject },
    submit,
  };
  const pending = sendAllQueuedMessages(batch);
  expect(current()).toEqual([]);
  const appended = queueComposerMessage({
    queue,
    agentId: "chat",
    text: "new",
    attachments: [image],
  }).queued;
  await sendAllQueuedMessages(batch);
  expect(submit).toHaveBeenCalledTimes(1);
  send.resolve();
  await pending;
  expect(current()).toEqual([appended]);
});

it("restores the original entries, attachments and order ahead of new input on failure without editing the draft", async () => {
  const original = rows(6);
  original[4].attachments = [comment, image];
  const { Track, queue, current, draft, submit, onError } = fixture(original);
  const send = deferred();
  submit.mockImplementation(() => send.promise);
  render(<Track behavior="steer" />);
  fireEvent.click(action(0, /^Send all .*steer/));
  expect(current()).toEqual([]);
  act(() => {
    queueComposerMessage({ queue, agentId: "chat", text: "queued later", attachments: [] });
  });
  const appended = current()[0];
  await act(async () => {
    send.reject(new Error("Synthetic rejection"));
  });
  expect(current()).toEqual([...original, appended]);
  expect(onError).toHaveBeenLastCalledWith("Synthetic rejection");
  expect(visible()).toHaveLength(5);
  expect(screen.getByLabelText("2 attachments")).toBeTruthy();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(draft).not.toHaveBeenCalled();
});

it.each(["accepted", "rejected", "unknown"] as const)(
  "handles the %s submission outcome when the RPC throws",
  async (outcome) => {
    const original = rows(2);
    const { Track, current, submit, onError } = fixture(original);
    f.reject.mockReturnValue(outcome);
    const sendAgentMessage = vi.fn().mockRejectedValue(new Error("Lost response"));
    submit.mockImplementation((text, attachments, _origin, submission) =>
      dispatchComposerAgentMessage({
        agentId: "chat",
        text,
        attachments,
        submission,
        client: { sendAgentMessage, uploadFile: vi.fn(), getLastServerInfoMessage: () => null },
        activeTurnBehavior: "steer",
      }),
    );
    render(<Track behavior="steer" />);
    await act(async () => {
      fireEvent.click(action(0, all));
    });
    expect(sendAgentMessage).toHaveBeenCalledExactlyOnceWith(
      "chat",
      "Message 1\n\nMessage 2",
      expect.objectContaining({ activeTurnBehavior: "steer" }),
    );
    expect(f.begin).toHaveBeenCalledWith(
      "chat",
      expect.objectContaining({ text: "Message 1\n\nMessage 2" }),
      undefined,
    );
    expect(f.reject).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenLastCalledWith("Lost response");
    expect(current()).toEqual(outcome === "accepted" ? [] : original);
  },
);

it("keeps a late failure in its original queue without reporting it to a different composer", async () => {
  const a = fixture(rows(3));
  const b = fixture(rows(2));
  const pending = deferred();
  a.submit.mockImplementation(() => pending.promise);
  const view = render(<a.Track />);
  fireEvent.click(action(0, all));
  view.rerender(<b.Track />);
  await act(async () => {
    pending.reject(new Error("Old host"));
  });
  expect(a.ids()).toEqual(["1", "2", "3"]);
  expect(b.ids()).toEqual(["1", "2"]);
  expect(a.onError).not.toHaveBeenCalledWith("Old host");
  expect(b.onError).not.toHaveBeenCalled();
  expect(b.submit).not.toHaveBeenCalled();
});

it("keeps edit and reorder during active compaction while withholding immediate actions", () => {
  const { Track, ids } = fixture(rows(2));
  f.head.set("chat", [{ kind: "compaction", status: "loading" }]);
  const view = render(<Track />);
  expect(screen.queryByRole("button", { name: all })).toBeNull();
  expect(screen.queryByRole("button", { name: now })).toBeNull();
  expect(action(0, edit)).toBeTruthy();
  fireEvent.click(action(0, later));
  expect(ids()).toEqual(["2", "1"]);
  f.head.clear();
  f.tail.set("chat", [{ kind: "compaction", status: "loading" }]);
  view.rerender(<Track behavior="steer" />);
  expect(screen.queryByRole("button", { name: all })).toBeNull();
  view.rerender(<Track running={false} />);
  expect(action(0, "Send all (2)")).toBeTruthy();
  f.tail.set("chat", [{ kind: "compaction", status: "completed" }]);
  view.rerender(<Track behavior="interrupt" />);
  expect(action(0, /^Send all .*interrupt/)).toBeTruthy();
  expect(action(0, now)).toBeTruthy();
});

it("does not deliver while disconnected or mutate a locked queue", () => {
  const { Track, submit, draft, ids } = fixture(rows(2));
  render(<Track canSend={false} canEdit={false} />);
  expect(screen.queryByRole("button", { name: all })).toBeNull();
  expect(screen.queryByRole("button", { name: now })).toBeNull();
  fireEvent.click(action(0, later));
  fireEvent.click(action(0, edit));
  expect(ids()).toEqual(["1", "2"]);
  expect(submit).not.toHaveBeenCalled();
  expect(draft).not.toHaveBeenCalled();
});
