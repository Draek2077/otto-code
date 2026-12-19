import { z } from "zod";
import type { AgentTimelineRow } from "../../../agent/agent-timeline-store-types.js";
import {
  conversationRow,
  sameDirectory,
  type HistoryDatabase,
  type NativeQuery,
} from "./provider-rows.js";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PARTS = 100_000;

// Select only conversational text. Never hydrate tools, prompt attachments
// or reasoning into the host search index. Both joins are session-scoped.
const queryParts = `
SELECT m.id, m.time_created, json_extract(m.data,'$.role') AS role,
       json_extract(m.data,'$.agent') AS agent, json_extract(m.data,'$.mode') AS mode,
       json_extract(m.data,'$.summary') AS summary, p.id AS part,
       json_extract(p.data,'$.type') AS kind, json_extract(p.data,'$.synthetic') AS synthetic,
       json_extract(p.data,'$.ignored') AS ignored,
       CASE WHEN json_extract(p.data,'$.type')='text' THEN json_extract(p.data,'$.text') END AS text
FROM message m LEFT JOIN part p ON p.message_id=m.id AND m.session_id=p.session_id
WHERE m.session_id=? ORDER BY m.time_created, m.id, p.id LIMIT 100001`;

export function readOpenCodeMessages(
  db: HistoryDatabase,
  query: NativeQuery,
): AgentTimelineRow[] | null {
  const session = db
    .prepare("SELECT directory, revert FROM session WHERE id=?")
    .get(query.sessionId);
  if (!session || !sameDirectory(session.directory, query.cwd)) return null;
  const stop = session.revert == null ? null : Revert.parse(JSON.parse(String(session.revert)));
  return collectParts(db.prepare(queryParts).iterate(query.sessionId), stop);
}

function isConversationPart(part: Record<string, unknown>) {
  return (
    part.kind === "text" &&
    !part.ignored &&
    !part.synthetic &&
    !part.summary &&
    part.agent !== "compaction" &&
    part.mode !== "compaction"
  );
}

const Revert = z
  .object({ messageID: z.string().min(1), partID: z.string().min(1).optional() })
  .nullable();
function atRevert(part: Record<string, unknown>, stop: z.infer<typeof Revert>) {
  return stop && part.id === stop.messageID && (!stop.partID || part.part === stop.partID);
}

function collectParts(parts: Iterable<Record<string, unknown>>, stop: z.infer<typeof Revert>) {
  const rows: AgentTimelineRow[] = [];
  let bytes = 0,
    count = 0,
    previous: unknown;
  for (const part of parts) {
    if (++count > MAX_PARTS) return null;
    if (atRevert(part, stop)) return rows.length ? rows : null;
    if (!isConversationPart(part)) continue;
    if (part.role !== "user" && part.role !== "assistant") return null;
    if (typeof part.text !== "string") return null;
    bytes += Buffer.byteLength(part.text);
    if (bytes > MAX_BYTES) return null;
    if (!part.text) continue;
    const last = rows.at(-1)?.item;
    if (
      part.id === previous &&
      last &&
      (last.type === "user_message" || last.type === "assistant_message")
    )
      last.text += part.text;
    else rows.push(conversationRow(rows.length + 1, part.role, part.text, part.time_created));
    previous = part.id;
  }
  return !stop && rows.length ? rows : null;
}
