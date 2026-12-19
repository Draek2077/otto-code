import { isAbsolute, normalize } from "node:path";
import type { AgentTimelineRow } from "../../../agent/agent-timeline-store-types.js";
import { normalizeProviderReplayTimestamp } from "../../../agent/provider-history-timestamps.js";

export interface NativeQuery {
  provider: "codex" | "opencode";
  sessionId: string;
  cwd: string;
}

export type ReadNative = (query: NativeQuery) => Promise<AgentTimelineRow[] | null>;
export interface HistoryDatabase {
  prepare(sql: string): {
    get(...args: string[]): Record<string, unknown> | undefined;
    iterate(...args: string[]): Iterable<Record<string, unknown>>;
  };
  exec(sql: string): void;
  close(): void;
}

export function sameDirectory(left: unknown, right: string): boolean {
  if (typeof left !== "string" || !isAbsolute(left) || !isAbsolute(right)) return false;
  const key = (value: string) =>
    process.platform === "win32"
      ? normalize(value)
          .replace(/^\\\\\?\\(?=[a-z]:\\)/i, "")
          .toLowerCase()
      : normalize(value);
  return key(left) === key(right);
}

export function conversationRow(
  seq: number,
  role: "user" | "assistant",
  text: string,
  time: unknown,
): AgentTimelineRow {
  return {
    seq,
    timestamp: normalizeProviderReplayTimestamp(time) ?? "1970-01-01T00:00:00.000Z",
    item: { type: role === "user" ? "user_message" : "assistant_message", text },
  };
}
