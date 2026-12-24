import type { ComponentType, ReactNode } from "react";
import type { Board } from "../otto/kanban.js";

/** The plugin owns project selection, provider operations, drafts and refreshes. */
export interface KanbanScope {
  projects: readonly { projectId: string; projectDisplayName: string }[];
  projectId: string | null;
  onSelectProject(id: string): void;
  error?: string;
  retry?(): void;
}

export interface KanbanPageProps {
  scope: KanbanScope;
  compact: boolean;
  children?: ReactNode;
  board?: Board;
  unconfigured?: boolean;
  loading?: boolean;
  error?: string;
  pollingFailed?: boolean;
  saved?: boolean;
  onRefresh?(): void;
  onSettings?(): void;
  onBack?(): void;
  onCreate?(): void;
  onLink?(): void;
  selection?: {
    columnId: string;
    onColumnChange(id: string): void;
    onSelectCard(id: string): void;
  };
}

export declare const KanbanPage: ComponentType<KanbanPageProps>;
export declare const KanbanStatus: ComponentType<{ error?: string; retry?(): void }>;
