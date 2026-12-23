import type { ContextCategory } from "@getpaseo/plugin/otto/context-management";
export interface ContextSourceSelection {
  nodeId: string | null;
  category: ContextCategory | null;
  /** Explicitly chosen tab stays with the selected file across compact layout changes. */
  view?: "source" | "preview";
  findingId?: string;
  sourceRevision?: string;
  line?: number;
  lineEnd?: number;
}
