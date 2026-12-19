import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { AgentTimelineRow } from "../../../agent/agent-timeline-store-types.js";
import { readCodexRollout } from "./codex-rollout.js";
import { readOpenCodeMessages } from "./opencode-store.js";
import type { NativeQuery, HistoryDatabase } from "./provider-rows.js";

// Called only on the search worker. The path comes from the host, never a
// request or a provider handle. An absent, busy or unfamiliar store is a miss.
export async function readProviderStore(
  query: NativeQuery,
  roots = {
    codex: process.env.CODEX_HOME || join(homedir(), ".codex"),
    opencode: join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode"),
  },
): Promise<AgentTimelineRow[] | null> {
  const root = roots[query.provider];
  if (!isAbsolute(root)) return null;
  const file = join(root, query.provider === "codex" ? "state_5.sqlite" : "opencode.db");
  try {
    if (!(await lstat(file)).isFile()) return null;
    // @types/node 20 does not declare node:sqlite.
    const moduleName = "node:sqlite";
    const sqlite = (await import(moduleName)) as {
      DatabaseSync: new (file: string, options: { readOnly: true }) => HistoryDatabase;
    };
    const db = new sqlite.DatabaseSync(file, { readOnly: true });
    try {
      db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
      if (query.provider === "opencode") return readOpenCodeMessages(db, query);
      // Resolve the single thread row, then release the read transaction before streaming.
      const thread = db
        .prepare("SELECT rollout_path, cwd FROM threads WHERE id=?")
        .get(query.sessionId);
      return readCodexRollout(thread, root, query).catch(() => null);
    } finally {
      db.close();
    }
  } catch {
    // Native database errors leave the search index untouched.
    return null;
  }
}
