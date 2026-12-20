import { createTempDir, removeTempDir } from "../../../../test-utils/temp-dir.js";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { StoredAgentRecord } from "../../../agent/agent-storage.js";
import { prepareAgentMessage, projectAgentMessages } from "../../../agent/agent-messages/index.js";
import { createOfflineHistoryReader } from "./offline-history.js";
import type { SearchChat } from "./types.js";

const chat: SearchChat = {
  id: "parent",
  title: "Old chat",
  provider: "pi",
  workspaceId: "workspace",
  projectId: "project",
  projectName: "Project",
  archived: true,
};
const timestamp = "2026-11-10T00:00:00.000Z";

async function withHistory(run: (path: string, stored: StoredAgentRecord) => Promise<void>) {
  const home = await createTempDir(join(tmpdir(), "otto-offline-history-"), { cleanup: "manual" });
  const path = join(home, "fixture.jsonl");
  const stored: StoredAgentRecord = {
    id: chat.id,
    workspaceId: chat.workspaceId ?? undefined,
    provider: chat.provider,
    cwd: home,
    config: {},
    createdAt: timestamp,
    updatedAt: timestamp,
    labels: {},
    lastStatus: "closed",
    persistence: { provider: "pi", sessionId: "session-a", nativeHandle: path },
  };
  const entries = [
    { type: "session", id: "session-a" },
    {
      type: "message",
      id: "first",
      parentId: null,
      timestamp,
      message: { role: "user", content: "question" },
    },
    {
      type: "message",
      id: "abandoned",
      parentId: "first",
      timestamp,
      message: { role: "assistant", content: "discarded branch" },
    },
    {
      type: "message",
      id: "tool",
      parentId: "first",
      timestamp,
      message: { role: "toolResult", content: "private tool output" },
    },
    {
      type: "message",
      id: "current",
      parentId: "tool",
      timestamp,
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "valid answer" },
          { type: "thinking", text: "private reasoning" },
        ],
      },
    },
  ];
  try {
    await writeFile(path, entries.map((entry) => JSON.stringify(entry)).join("\n"));
    await run(path, stored);
  } finally {
    await removeTempDir(home);
  }
}

it("recovers the active branch and indexes only conversation text", async () => {
  await withHistory(async (_path, stored) => {
    const get = vi.fn(async () => stored);
    const reader = createOfflineHistoryReader({ get });
    expect(reader.supports("pi")).toBe(true);
    expect(reader.supports("opencode")).toBe(false);
    const rows = await reader.read(chat, new AbortController().signal);
    expect(rows?.map((row) => row.item)).toEqual([
      { type: "user_message", text: "question" },
      { type: "assistant_message", text: "valid answer" },
    ]);
    expect(get).toHaveBeenCalledTimes(2);
  });
});

it("rejects another session's file and a changed record during recovery", async () => {
  await withHistory(async (path, stored) => {
    const wrong = {
      ...stored,
      persistence: { provider: "pi", sessionId: "session-b", nativeHandle: path },
    };
    const misplaced = createOfflineHistoryReader({ get: async () => wrong });
    expect(await misplaced.read(chat, new AbortController().signal)).toBeNull();
    const get = vi
      .fn()
      .mockResolvedValueOnce(stored)
      .mockResolvedValueOnce({ ...stored, updatedAt: "later" });
    const changed = createOfflineHistoryReader({ get });
    expect(await changed.read(chat, new AbortController().signal)).toBeNull();
  });
});

it("recovers only visible 0.9 turns from the owning built-in provider, including aliases", async () => {
  await withHistory(async (_path, stored) => {
    const provider = "saved-local-alias";
    const metadata = {
      messages: [
        { role: "system", content: "system text" },
        { role: "user", content: "project rules", subtreeInstructionDir: "folder" },
        { role: "user", content: "summary", isCompactionSummary: true },
        { role: "user", content: "Question" },
        { role: "assistant", content: null, reasoning: "hidden reasoning" },
        { role: "tool", content: "private output" },
        { role: "assistant", content: "Answer", reasoning_content: "hidden reasoning" },
      ],
    };
    const record = {
      ...stored,
      provider,
      persistence: { provider, sessionId: "old-id", metadata },
    };
    const get = async () => record;
    const reader = (owner: string) =>
      createOfflineHistoryReader({ get }, { providerOwner: () => owner });
    const target = { ...chat, provider };
    const signal = new AbortController().signal;
    expect(await reader("unrelated-provider").read(target, signal)).toBeNull();
    const otto = reader("otto-openai-compatible-provider");
    expect(otto.supports(provider)).toBe(true);
    expect((await otto.read(target, signal))?.map((row) => row.item)).toEqual([
      { type: "user_message", text: "Question" },
      { type: "assistant_message", text: "Answer" },
    ]);
    record.persistence.sessionId = "plugin:current-format";
    expect(await otto.read(target, signal)).toBeNull();
  });
});

it("does not start a live or mismatched native read and drops a result if the chat opens", async () => {
  await withHistory(async (_path, stored) => {
    const provider = "codex";
    const target = { ...chat, provider };
    const handle = { provider, sessionId: "one", nativeHandle: "other" };
    const current = { ...stored, provider, persistence: handle };
    let live = false;
    const readNative = vi.fn(async () => {
      live = true;
      return [{ seq: 1, timestamp, item: { type: "assistant_message" as const, text: "stale" } }];
    });
    const reader = createOfflineHistoryReader(
      { get: async () => current },
      { readNative, isOpen: () => live },
    );
    const read = () => reader.read(target, new AbortController().signal);
    expect(await read()).toBeNull();
    expect(readNative).not.toHaveBeenCalled();
    handle.nativeHandle = "one";
    expect(await read()).toBeNull();
    expect(await read()).toBeNull();
    expect(readNative).toHaveBeenCalledTimes(1);
  });
});

it("projects legacy injected prompts exactly once, preserving quoted human examples", async () => {
  const notification = "<otto-system>\nAgent task completed\n</otto-system>";
  const reminder =
    "<system-reminder>\nYou have 3 unfinished item(s) on your task list. As you work, keep it current: mark items completed the moment you finish them rather than in a batch at the end.\n</system-reminder>";
  const original = "Please continue";
  const nudged = original + "\n\n" + reminder;
  const human = (text: string) => {
    const { prompt } = prepareAgentMessage(text);
    if (typeof prompt !== "string") throw new Error("Expected text");
    return prompt;
  };
  const project = (text: string) => projectAgentMessages({ type: "user_message", text })[0] ?? null;
  expect(project(notification)).toBeNull();
  expect(project(nudged)).toMatchObject({ text: original });
  expect(project(reminder.replace("3 unfinished", "many unfinished"))).toMatchObject({
    text: reminder.replace("3 unfinished", "many unfinished"),
  });
  for (const text of [notification, nudged]) expect(project(human(text))).toMatchObject({ text });
  await withHistory(async (_path, stored) => {
    const provider = "codex";
    const current = { ...stored, provider, persistence: { provider, sessionId: "one" } };
    const reader = createOfflineHistoryReader(
      { get: async () => current },
      {
        readNative: async () =>
          [notification, nudged, human(notification)].map((text, seq) => ({
            seq,
            timestamp,
            item: { type: "user_message", text },
          })),
      },
    );
    const rows = await reader.read({ ...chat, provider }, new AbortController().signal);
    expect(rows?.map((row) => row.item)).toMatchObject([
      { text: original },
      { text: notification },
    ]);
  });
});
