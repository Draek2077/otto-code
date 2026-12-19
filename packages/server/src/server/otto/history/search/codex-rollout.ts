import { lstat, open, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pipeline } from "node:stream/promises";
import type { Transform } from "node:stream";
import type { AgentTimelineRow } from "../../../agent/agent-timeline-store-types.js";
import { conversationRow, sameDirectory, type NativeQuery } from "./provider-rows.js";

const MAX_BYTES = 128 * 1024 * 1024;
const MAX_VISIBLE_BYTES = 8 * 1024 * 1024;
const MAX_EVENTS = 100_000;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

async function readRollout(file: string, query: NativeQuery) {
  const before = await lstat(file);
  if (!before.isFile() || !before.size || before.size > MAX_BYTES) return null;
  const fd = await open(file, "r");
  try {
    const stream = fd.createReadStream({ autoClose: false, end: before.size - 1 });
    const parser = new Rollout(query);
    const consume = async (chunks: AsyncIterable<Buffer>) => {
      const decoder = new StringDecoder("utf8");
      let bytes = 0,
        line = "";
      for await (const chunk of chunks) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) throw new Error("Codex history exceeds the read budget");
        const lines = decoder.write(chunk).split("\n");
        lines[0] = line + lines[0];
        line = lines.pop() ?? "";
        if (line.length > MAX_VISIBLE_BYTES) throw new Error("Oversized Codex event");
        for (const value of lines) parser.accept(value);
      }
      parser.accept(line + decoder.end());
    };
    if (file.endsWith(".zst")) {
      const moduleName = "node:zlib";
      const zlib = (await import(moduleName)) as { createZstdDecompress: () => Transform };
      await pipeline(stream, zlib.createZstdDecompress(), consume);
    } else await pipeline(stream, consume);
    for (const after of [await fd.stat(), await lstat(file)]) {
      if (
        after.ino !== before.ino ||
        after.dev !== before.dev ||
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs ||
        after.ctimeMs !== before.ctimeMs
      )
        return null;
    }
    return parser.rows.length ? parser.rows : null;
  } finally {
    await fd.close();
  }
}

async function rolloutPath(root: string, path: string, id: string) {
  if (!isAbsolute(path)) return null;
  // Codex can compress a rollout without changing the original SQLite path.
  const file = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT" || !path.endsWith(".jsonl")) throw error;
    return realpath(path + ".zst");
  });
  const parts = relative(await realpath(root), file).split(sep);
  if (parts[0] !== "sessions" && parts[0] !== "archived_sessions") return null;
  const name = basename(file).replace(/\.zst$/, "");
  return name.startsWith("rollout-") && name.endsWith("-" + id + ".jsonl") ? file : null;
}

// Only provider-visible conversation events belong in search. In particular,
// raw response_item messages can include developer context and tool payloads.
function completedText(item: Record<string, unknown>) {
  if (!Array.isArray(item.content)) return null;
  const parts: string[] = [];
  for (const block of item.content) {
    const part = record(block);
    if ((part?.type === "text" || part?.type === "Text") && typeof part.text === "string")
      parts.push(part.text);
  }
  return parts.join(item.type === "UserMessage" ? "\n" : "");
}

class Rollout {
  readonly rows: AgentTimelineRow[] = [];
  private readonly turns: number[] = [];
  private format?: "old" | "items";
  private turnId: unknown;
  private count = 0;
  private visibleBytes = 0;
  constructor(private readonly query: NativeQuery) {}
  accept(line: string) {
    if (!line.trim()) return;
    if (++this.count > MAX_EVENTS) throw new Error("Too many Codex events");
    const event = record(JSON.parse(line));
    const payload = record(event?.payload);
    if (!event || !payload) throw new Error("Invalid Codex event");
    if (this.count === 1) {
      if (
        event.type !== "session_meta" ||
        payload.id !== this.query.sessionId ||
        !sameDirectory(payload.cwd, this.query.cwd)
      )
        throw new Error("Mismatched Codex session");
      return;
    }
    if (event.type === "session_meta") throw new Error("Unexpected second session");
    if (event.type !== "event_msg") return;
    if (payload.thread_id !== undefined && payload.thread_id !== this.query.sessionId)
      throw new Error("Mismatched Codex thread");
    if (payload.type === "thread_rolled_back") {
      this.rollback(payload.num_turns);
      return;
    }
    this.addMessage(payload, event.timestamp);
  }

  private addMessage(payload: Record<string, unknown>, timestamp: unknown) {
    const message = visibleMessage(payload);
    if (!message) return;
    if (this.format && this.format !== message.format) throw new Error("Mixed Codex event formats");
    this.format = message.format;
    if (message.role === "user" && (!payload.turn_id || payload.turn_id !== this.turnId)) {
      this.turns.push(this.rows.length);
      this.turnId = payload.turn_id;
    }
    this.visibleBytes += Buffer.byteLength(message.text);
    if (this.visibleBytes > MAX_VISIBLE_BYTES)
      throw new Error("Conversation exceeds the search budget");
    if (message.text)
      this.rows.push(conversationRow(this.rows.length + 1, message.role, message.text, timestamp));
  }
  private rollback(n: unknown) {
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > this.turns.length)
      throw new Error("Invalid Codex rollback");
    this.rows.length = this.turns[this.turns.length - n];
    this.turns.length -= n;
    this.turnId = undefined;
  }
}

function visibleMessage(
  payload: Record<string, unknown>,
): { role: "user" | "assistant"; text: string; format: "old" | "items" } | null {
  if (payload.type === "item_completed") {
    const item = record(payload.item);
    if (!item || (item.type !== "UserMessage" && item.type !== "AgentMessage")) return null;
    const text = completedText(item);
    if (text === null) throw new Error("Unknown Codex message format");
    return { role: item.type === "UserMessage" ? "user" : "assistant", text, format: "items" };
  }
  if (payload.type !== "user_message" && payload.type !== "agent_message") return null;
  if (typeof payload.message !== "string") throw new Error("Unknown legacy message format");
  return {
    role: payload.type === "user_message" ? "user" : "assistant",
    text: payload.message,
    format: "old",
  };
}

export async function readCodexRollout(
  thread: Record<string, unknown> | undefined,
  root: string,
  query: NativeQuery,
) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(query.sessionId)) return null;
  if (!thread || typeof thread.rollout_path !== "string" || !sameDirectory(thread.cwd, query.cwd))
    return null;
  const file = await rolloutPath(root, thread.rollout_path, query.sessionId);
  if (!file) return null;
  return readRollout(file, query);
}
