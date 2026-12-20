import { createTempDir, removeTempDir } from "../../../../test-utils/temp-dir.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createTestLogger } from "../../../../test-utils/test-logger.js";
import { createOfflineHistoryReader } from "./offline-history.js";
import { readProviderStore } from "./provider-store.js";
import { ChatSearchService } from "./service.js";
import type { SearchChat } from "./types.js";
import type { StoredAgentRecord } from "../../../agent/agent-storage.js";

const roots: string[] = [];
const timestamp = "2026-11-10T00:00:00.000Z";
const sessionId = "019af020-4033-7999-8899-776655443322";
const databaseModule = "node:sqlite";
const compressionModule = "node:zlib";
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await removeTempDir(root);
});

async function fixture() {
  const root = await createTempDir(join(tmpdir(), "otto-history-providers-"), {
    cleanup: "manual",
  });
  roots.push(root);
  const cwd = join(root, "repo");
  const codex = join(root, "codex");
  const opencode = join(root, "opencode");
  await mkdir(join(codex, "sessions"), { recursive: true });
  await mkdir(opencode);
  const { DatabaseSync } = await import(databaseModule);
  const rollout = join(codex, "sessions", "rollout-2026-11-10-" + sessionId + ".jsonl");
  const index = join(codex, "state_5.sqlite");
  const db = new DatabaseSync(index);
  try {
    db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY, cwd TEXT, rollout_path TEXT)");
    db.prepare("INSERT INTO threads VALUES(?,?,?)").run(sessionId, cwd, rollout);
  } finally {
    db.close();
  }
  return { root, cwd, codex, opencode, rollout, index };
}

function transcript(cwd: string) {
  const meta = { type: "session_meta", payload: { id: sessionId, cwd } };
  const message = (turn: string, type: string, text: string) => ({
    type: "event_msg",
    timestamp,
    payload: {
      type: "item_completed",
      thread_id: sessionId,
      turn_id: turn,
      item: { type, content: [{ type: type === "UserMessage" ? "text" : "Text", text }] },
    },
  });
  return [
    meta,
    { type: "response_item", payload: { role: "user", content: "private developer context" } },
    message("a", "UserMessage", "where is the orchard?"),
    message("a", "Reasoning", "private reasoning"),
    message("a", "AgentMessage", "near the café"),
    message("b", "UserMessage", "discard me"),
    message("b", "AgentMessage", "discard me too"),
    { type: "event_msg", payload: { type: "thread_rolled_back", num_turns: 1 } },
  ]
    .map((event) => JSON.stringify(event))
    .join("\n");
}

it("streams a compressed Codex transcript through search without opening a chat or modifying the native files", async () => {
  const { root, cwd, codex, rollout, index } = await fixture();
  const { zstdCompressSync } = await import(compressionModule);
  const compressed = zstdCompressSync(transcript(cwd));
  await writeFile(rollout + ".zst", compressed);
  const indexBefore = await readFile(index);
  vi.stubEnv("CODEX_HOME", codex);
  const chat: SearchChat = {
    id: "chat",
    provider: "codex",
    title: "Closed",
    workspaceId: "ws",
    projectId: "project",
    projectName: "Example",
    archived: false,
  };
  const stored: StoredAgentRecord = {
    id: chat.id,
    provider: chat.provider,
    cwd,
    workspaceId: "ws",
    createdAt: timestamp,
    updatedAt: timestamp,
    labels: {},
    lastStatus: "closed",
    persistence: { provider: "codex", sessionId, nativeHandle: sessionId },
  };
  const get = vi.fn(async () => stored);
  const service = new ChatSearchService({
    home: root,
    logger: createTestLogger(),
    list: async () => [chat],
    snapshot: () => null,
    offlineHistory: (readNative) => createOfflineHistoryReader({ get }, { readNative }),
  });
  try {
    const find = (query: string) => service.search({ query }, () => true);
    expect((await find("orchard")).hits).toHaveLength(0);
    await vi.waitFor(
      async () =>
        expect((await find("orchard")).hits).toMatchObject([{ id: "chat", role: "user" }]),
      { timeout: 5000 },
    );
    expect((await find("café")).hits).toMatchObject([{ role: "assistant" }]);
    for (const hidden of ["private", "discard"]) expect((await find(hidden)).hits).toHaveLength(0);
    expect(get).toHaveBeenCalledTimes(2);
    expect(await readFile(rollout + ".zst")).toEqual(compressed);
    expect(await readFile(index)).toEqual(indexBefore);
  } finally {
    await service.close();
  }
});

it("checks the Codex directory, file identity and rollback before accepting any rows", async () => {
  const files = await fixture();
  const { cwd, rollout } = files;
  const read = (dir = cwd) => readProviderStore({ provider: "codex", cwd: dir, sessionId }, files);
  await writeFile(rollout, transcript(cwd));
  expect((await read())?.map((row) => row.item)).toEqual([
    { type: "user_message", text: "where is the orchard?" },
    { type: "assistant_message", text: "near the café" },
  ]);
  expect(await read(join(cwd, "another"))).toBeNull();
  for (const invalid of [
    transcript(cwd).replace(sessionId, "someone-else"),
    transcript(cwd).replace('"num_turns":1', '"num_turns":3'),
    transcript(cwd) + "\n{",
  ]) {
    await writeFile(rollout, invalid);
    expect(await read()).toBeNull();
  }
});

it("reads OpenCode text in session order, respecting partial reverts, synthetic context and compaction", async () => {
  const files = await fixture();
  const { cwd, opencode } = files;
  const { DatabaseSync } = await import(databaseModule);
  const file = join(opencode, "opencode.db");
  const db = new DatabaseSync(file);
  try {
    db.exec(
      "CREATE TABLE session(id TEXT PRIMARY KEY,directory TEXT,revert TEXT);CREATE TABLE message(id TEXT,session_id TEXT,data TEXT,time_created INTEGER);CREATE TABLE part(id TEXT,session_id TEXT,message_id TEXT,data TEXT)",
    );
    db.prepare("INSERT INTO session VALUES(?,?,?)").run(
      sessionId,
      cwd,
      JSON.stringify({ messageID: "b", partID: "7" }),
    );
    const message = db.prepare("INSERT INTO message VALUES(?,?,?,?)");
    message.run("a", sessionId, '{"role":"user"}', 1);
    message.run("aa", sessionId, '{"role":"assistant","summary":true}', 2);
    message.run("b", sessionId, '{"role":"assistant"}', 3);
    const part = db.prepare("INSERT INTO part VALUES(?,?,?,?)");
    part.run("1", sessionId, "a", '{"type":"text","text":"Hello"}');
    part.run("2", sessionId, "a", '{"type":"text","text":"hidden","synthetic":true}');
    part.run("3", sessionId, "aa", '{"type":"text","text":"summary"}');
    part.run("4", "other", "b", '{"type":"text","text":"other session"}');
    part.run("5", sessionId, "b", '{"type":"reasoning","text":"hidden"}');
    part.run("6", sessionId, "b", '{"type":"text","text":"Answer"}');
    part.run("7", sessionId, "b", '{"type":"text","text":"removed"}');
  } finally {
    db.close();
  }
  const before = await readFile(file);
  const read = (dir: string) =>
    readProviderStore({ provider: "opencode", sessionId, cwd: dir }, files);
  expect((await read(cwd))?.map((row) => row.item)).toEqual([
    { type: "user_message", text: "Hello" },
    { type: "assistant_message", text: "Answer" },
  ]);
  expect(await read(join(cwd, "other"))).toBeNull();
  expect(await readFile(file)).toEqual(before);
});
