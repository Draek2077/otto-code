import type { WorkspaceComposerAttachment } from "@/attachments/types";
import { useWorkspaceAttachmentsStore } from "@/attachments/workspace-attachments-store";

type Review = Extract<WorkspaceComposerAttachment, { kind: "review" }>;

/** Changes is one publisher in a workspace shared with browser, editor and chat context. */
export function publishDiffReview(scopeKey: string, review: Review | null) {
  if (!review) return;
  const store = useWorkspaceAttachmentsStore.getState();
  const current = store.attachmentsByScope[scopeKey] ?? [];
  store.setWorkspaceAttachments({
    scopeKey,
    attachments: [...current.filter((item) => item.kind !== "review"), review],
  });
  return () => {
    const latest = useWorkspaceAttachmentsStore.getState();
    const items = latest.attachmentsByScope[scopeKey];
    if (items?.includes(review)) {
      latest.setWorkspaceAttachments({
        scopeKey,
        attachments: items.filter((item) => item !== review),
      });
    }
  };
}

export function reviewCheckoutBranch(
  status: import("@/git/use-status-query").CheckoutStatusPayload | null,
) {
  if (!status || status.error) return undefined;
  return status.isGit ? (status.currentBranch ?? null) : null;
}

/** A retained editor can outlive its checkout branch. Filter at submission, too. */
export function onCheckoutBranch(
  items: readonly WorkspaceComposerAttachment[],
  branch: string | null | undefined,
): readonly WorkspaceComposerAttachment[] {
  if (!items.length) return items;
  const suffix = ":branch=" + encodeURIComponent(branch === "HEAD" ? "" : (branch?.trim() ?? ""));
  return items.filter((item) => {
    if (item.kind === "editor_context" && item.searchDraft)
      return branch !== undefined && item.searchDraft.key.endsWith(suffix);
    if (item.kind === "review" && item.reviewDraftKey.includes(":branch="))
      return branch !== undefined && item.reviewDraftKey.includes(suffix + ":mode=");
    return true;
  });
}
