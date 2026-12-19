import { createHash } from "node:crypto";
import { isMap, isScalar, isSeq, parseDocument, type Document } from "yaml";
import { z } from "zod";
import { removeWikiLinksTo } from "./links.js";
import { knowledgeHeadingOffsets } from "./markdown-structure.js";

export const knowledgeKinds = {
  decision: "decisions",
  constraint: "constraints",
  requirement: "requirements",
  architecture: "architectures",
  finding: "findings",
  project: "projects",
  reference: "references",
} as const;

export type KnowledgeKind = keyof typeof knowledgeKinds;

const metadataSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum([
      "decision",
      "constraint",
      "requirement",
      "architecture",
      "finding",
      "project",
      "reference",
    ]),
    title: z.string().min(1),
    status: z.enum(["proposed", "confirmed", "superseded"]),
    tags: z.array(z.string()),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .passthrough();

const timelineSchema = z.array(
  z
    .object({
      time: z.string().datetime(),
      kind: z.string().min(1),
      summary: z.string(),
    })
    .passthrough(),
);

export interface KnowledgePage {
  metadata: z.infer<typeof metadataSchema>;
  statement: string;
  /** Original timeline with normalized line endings, including unknown fields/event kinds. */
  timeline: string;
  revision: string;
}

export function digest(body: string | Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

export function parseKnowledgePage(raw: string): KnowledgePage {
  const parts = splitPage(raw);
  const document = parseDocument(parts.frontmatter, { uniqueKeys: true });
  if (document.errors.length) throw new Error("Invalid Knowledge frontmatter");
  const metadata = metadataSchema.parse(document.toJS());
  // splitPage validates the complete timeline when choosing its boundary.
  return { metadata, statement: parts.statement, timeline: parts.timeline, revision: digest(raw) };
}

interface PageParts {
  frontmatter: string;
  heading: string;
  statement: string;
  timeline: string;
}

const timelineHeading = "## Timeline";
const timelinePrefixLength = `${timelineHeading}\n\n`.length;

function splitPage(raw: string): PageParts {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(
    /^---\n([\s\S]*?)\n---\n\n?(# [^\n]+)\n\n<!-- compiled_truth -->\n\n/,
  );
  if (!match) throw new Error("Unsupported Knowledge Markdown; explicit migration required");
  const content = normalized.slice(match[0].length);
  const candidates = knowledgeHeadingOffsets({ content, heading: timelineHeading });
  if (!candidates.length) throw new Error("Knowledge timeline boundary is missing");
  const valid = candidates.filter((offset) =>
    validTimeline(content.slice(offset + timelinePrefixLength)),
  );
  if (valid.length !== 1 && !repeatedHistory(content, valid))
    throw new Error("Invalid or ambiguous Knowledge timeline boundaries");
  const offset = valid[0];
  return {
    frontmatter: match[1],
    heading: match[2],
    statement: content.slice(0, offset - 2),
    timeline: content.slice(offset + timelinePrefixLength),
  };
}

// COMPAT(knowledgeRepeatedHistory): added in v0.10.0, remove after 2027-04-24.
// Some 0.9 pages repeat the entire history before appending another event.
// Both suffixes parse because the second heading is a YAML comment. Keep the
// first boundary and all original history, including the repeated block.
function repeatedHistory(content: string, offsets: number[]): boolean {
  if (offsets.length !== 2) return false;
  const first = content.slice(offsets[0] + timelinePrefixLength, offsets[1] - 1);
  const second = content.slice(offsets[1] + timelinePrefixLength);
  return (
    first.startsWith("- time: ") && second.startsWith(first + "- time: ") && validTimeline(first)
  );
}

// COMPAT(knowledgeMarkdownStar): added in v0.10.0, remove after 2027-04-24.
// 0.9 accepted Markdown-escaped stars in quoted summaries. YAML retains
// the literal text but flags the escape. Only tolerate that exact diagnostic
// inside an event's summary. The original timeline remains the source of truth.
function onlySummaryStarEscapes(raw: string, document: Document): boolean {
  if (!isSeq(document.contents)) return false;
  const unmatched = new Set<number>();
  for (const {
    code,
    pos: [offset],
  } of document.errors) {
    if (code !== "BAD_DQ_ESCAPE" || !raw.startsWith("\\*", offset)) return false;
    unmatched.add(offset);
  }
  for (const event of document.contents.items) {
    if (!isMap(event)) return false;
    const summary = event.get("summary", true);
    if (!isScalar(summary) || summary.type !== "QUOTE_DOUBLE" || !summary.range) continue;
    const [start, end] = summary.range;
    for (const match of raw.slice(start, end).matchAll(/\\\*/g))
      unmatched.delete(start + match.index);
  }
  return unmatched.size === 0;
}

function validTimeline(raw: string): boolean {
  try {
    const document = parseDocument(raw, { uniqueKeys: true });
    if (document.errors.length && !onlySummaryStarEscapes(raw, document)) return false;
    return !raw.trim() || timelineSchema.safeParse(document.toJS()).success;
  } catch {
    return false;
  }
}

export interface KnowledgeEvent {
  kind: "decision" | "evidence" | "note" | "reversal" | "migration";
  text: string;
  recordedAt: string;
  source?: string;
}

export function appendPageEvent(input: {
  raw: string;
  event: KnowledgeEvent;
  statement?: string;
  /** Daemon-validated, owned metadata only. Unknown existing YAML stays intact. */
  metadata?: Readonly<Record<string, string | number | string[] | null>>;
}): string {
  const page = parseKnowledgePage(input.raw);
  const parts = splitPage(input.raw);
  const document = parseDocument(parts.frontmatter);
  document.set("updated_at", input.event.recordedAt);
  for (const [key, value] of Object.entries(input.metadata ?? {})) {
    if (value === null) document.delete(key);
    else document.set(key, value);
  }
  const changed = input.statement !== undefined && input.statement !== page.statement;
  if (changed && page.metadata.status === "confirmed") document.set("status", "proposed");
  const previousTimeline = parts.timeline.endsWith("\n") ? parts.timeline : `${parts.timeline}\n`;
  const heading =
    typeof input.metadata?.title === "string" ? `# ${input.metadata.title}` : parts.heading;
  return `---\n${document.toString()}---\n${heading}\n\n<!-- compiled_truth -->\n\n${input.statement ?? parts.statement}\n\n## Timeline\n\n${previousTimeline}${renderEvent(input.event)}\n`;
}

export function createDraftPage(input: {
  id: string;
  kind: KnowledgeKind;
  title: string;
  statement: string;
  tags: string[];
  now: string;
}): string {
  const metadata = {
    id: input.id,
    kind: input.kind,
    title: input.title,
    status: "proposed",
    tags: input.tags,
    created_at: input.now,
    updated_at: input.now,
  };
  const frontmatter = Object.entries(metadata)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n");
  return `---\n${frontmatter}\n---\n# ${input.title}\n\n<!-- compiled_truth -->\n\n${input.statement}\n\n## Timeline\n\n${renderEvent({ kind: "decision", text: "Knowledge draft created.", recordedAt: input.now })}\n`;
}

/** Deterministic reference repair is authorized by the selected page's purge.
 * It does not submit a new conclusion for review. Existing timeline bytes (with
 * the parser's established LF normalization) remain an unchanged prefix. */
export function repairPurgedPageLinks(input: {
  raw: string;
  id: string;
  reason: string;
  now: string;
}): string {
  parseKnowledgePage(input.raw);
  const parts = splitPage(input.raw);
  const statement = removeWikiLinksTo(parts.statement, input.id);
  if (statement === parts.statement) return input.raw;
  const metadata = parseDocument(parts.frontmatter);
  metadata.set("updated_at", input.now);
  const previousTimeline = parts.timeline.endsWith("\n") ? parts.timeline : `${parts.timeline}\n`;
  const event = renderEvent({
    kind: "note",
    recordedAt: input.now,
    text: `Removed current wiki-links to purged page ${input.id}. ${input.reason}`,
  });
  return `---\n${metadata.toString()}---\n${parts.heading}\n\n<!-- compiled_truth -->\n\n${statement}\n\n## Timeline\n\n${previousTimeline}${event}\n`;
}

function renderEvent(event: KnowledgeEvent): string {
  const lines = [
    `- time: ${JSON.stringify(event.recordedAt)}`,
    `  kind: ${JSON.stringify(event.kind)}`,
    `  summary: ${JSON.stringify(event.text)}`,
  ];
  if (event.source) lines.push(`  source: ${JSON.stringify(event.source)}`);
  return lines.join("\n");
}
