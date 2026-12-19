import { clearSentReviewDraftComments } from "@/review/store"; // OTTO(review-drafts)
import type { ComposerAttachment, WorkspaceComposerAttachment } from "@/attachments/types";
import { useWorkspaceAttachmentsStore } from "@/attachments/workspace-attachments-store";
import { isPullRequestContextAttachment } from "@/attachments/workspace-attachment-utils";

export function getAttachmentKey(attachment: WorkspaceComposerAttachment): string {
  if (attachment.kind === "editor_context") {
    // OTTO(review-drafts): an edited note replaces its pill but is not the sent version.
    return attachment.searchDraft
      ? JSON.stringify([
          "search",
          attachment.id,
          attachment.searchDraft.comment.updatedAt,
          attachment.note,
        ])
      : "editor:" + attachment.id;
  }
  if (attachment.kind === "browser_element") {
    return JSON.stringify({
      type: "browser_element",
      url: attachment.attachment.url,
      selector: attachment.attachment.selector,
      tag: attachment.attachment.tag,
      text: attachment.attachment.text,
      html: attachment.attachment.outerHTML,
      comment: attachment.attachment.comment ?? null,
    });
  }
  if (isPullRequestContextAttachment(attachment)) {
    return JSON.stringify({
      kind: attachment.kind,
      id: attachment.id,
    });
  }
  if (attachment.kind === "chat_history") {
    return JSON.stringify({
      kind: attachment.kind,
      id: attachment.id,
    });
  }
  return JSON.stringify({
    type: "review",
    cwd: attachment.attachment.cwd,
    mode: attachment.attachment.mode,
    baseRef: attachment.attachment.baseRef ?? null,
    reviewDraftKey: attachment.reviewDraftKey,
    comments: attachment.attachment.comments.map((comment) => ({
      filePath: comment.filePath,
      side: comment.side,
      lineNumber: comment.lineNumber,
      body: comment.body,
    })),
  });
}

export function removeWorkspaceAttachmentsMatching(selectedKey: string): void {
  const { attachmentsByScope, setWorkspaceAttachments } = useWorkspaceAttachmentsStore.getState();
  for (const [scopeKey, attachments] of Object.entries(attachmentsByScope)) {
    const nextAttachments = attachments.filter(
      (attachment) => getAttachmentKey(attachment) !== selectedKey,
    );
    if (nextAttachments.length !== attachments.length) {
      setWorkspaceAttachments({ scopeKey, attachments: nextAttachments });
    }
  }
}

function isSentContextAttachment(
  attachment: ComposerAttachment,
): attachment is WorkspaceComposerAttachment {
  return (
    attachment.kind === "browser_element" ||
    attachment.kind === "editor_context" || // OTTO(editor)
    attachment.kind === "chat_history" ||
    isPullRequestContextAttachment(attachment)
  );
}

export function removeSentContextAttachments(attachments: readonly ComposerAttachment[]): void {
  // OTTO(review-drafts): acknowledge only the search note version included in this message.
  for (const item of attachments) {
    if (item.kind === "editor_context" && item.searchDraft) {
      clearSentReviewDraftComments({
        key: item.searchDraft.key,
        comments: [item.searchDraft.comment],
      });
    }
  }
  const sentContextKeys = attachments.filter(isSentContextAttachment).map(getAttachmentKey);
  for (const key of sentContextKeys) {
    removeWorkspaceAttachmentsMatching(key);
  }
}
