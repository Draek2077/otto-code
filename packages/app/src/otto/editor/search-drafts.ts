import {
  buildWorkspaceAttachmentScopeKey,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { useReviewDraftStore, type ReviewDraftComment } from "@/review/store";
import type { EditorSearchPort } from "./workspace-ports";
import type { EditorSearchResult } from "@getpaseo/plugin/otto/editor";
type Match = EditorSearchResult["matches"][number];

// COMPAT(searchNoteDrafts): added in v0.10.0, review after 2027-06-19.
// 0.9 stores notes on source lines, separate from hunk-based review comments.
export function searchDraftKey(
  { hostId, root, workspaceId }: EditorSearchPort["contextScope"],
  branch: string | null | undefined,
) {
  const scope = buildWorkspaceAttachmentScopeKey({ serverId: hostId, cwd: root, workspaceId });
  return (
    scope.replace(/^workspace-attachments:/, "search-note:") +
    ":branch=" +
    encodeURIComponent(branch === "HEAD" ? "" : (branch?.trim() ?? ""))
  );
}

/** 0.9 search hits used a repository path. The editor now returns a host path.
 * Only remove this workspace's complete prefix. A basename is not an identity. */
export function searchNoteFile(root: string, file: string) {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(root);
  const normalize = (path: string) => (windows ? path.replaceAll("\\", "/") : path);
  const prefix = normalize(root).replace(/\/+$/, "") + "/";
  const path = normalize(file);
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function searchNoteId(key: string, comment: ReviewDraftComment) {
  return JSON.stringify(["search", key, comment.id]);
}

export function saveSearchNote(
  scopeKey: string,
  key: string,
  match: Match,
  previous: ReviewDraftComment | undefined,
  body: string,
) {
  const store = useReviewDraftStore.getState();
  const existing = previous && store.drafts[key]?.find((item) => item.id === previous.id);
  if (existing) store.updateComment({ key, id: existing.id, updates: { body } });
  const comment = existing
    ? useReviewDraftStore.getState().drafts[key]?.find((item) => item.id === existing.id)
    : store.addComment({
        key,
        comment: { filePath: match.file, side: "new", lineNumber: match.line, body },
      });
  if (!comment) return;
  const column = Math.max(0, match.column - 1 - 60);
  useWorkspaceAttachmentsStore.getState().addWorkspaceAttachment({
    scopeKey,
    attachment: {
      kind: "editor_context",
      id: searchNoteId(key, comment),
      file: match.file,
      locator: "source",
      note: body,
      excerpt: match.preview,
      searchDraft: { key, comment },
      range: {
        start: { line: match.line - 1, character: column },
        end: { line: match.line - 1, character: column + match.preview.length },
      },
    },
  });
}

export function removeSearchNote(scopeKey: string, key: string, comment: ReviewDraftComment) {
  useReviewDraftStore.getState().deleteComment({ key, id: comment.id });
  const store = useWorkspaceAttachmentsStore.getState();
  const id = searchNoteId(key, comment);
  store.setWorkspaceAttachments({
    scopeKey,
    attachments: (store.attachmentsByScope[scopeKey] ?? []).filter(
      (item) => item.kind !== "editor_context" || item.id !== id,
    ),
  });
}
