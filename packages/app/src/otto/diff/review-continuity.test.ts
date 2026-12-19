import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceComposerAttachment } from "@/attachments/types";
import {
  resetWorkspaceAttachmentsStore,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { removeSentContextAttachments } from "@/composer/attachments/workspace-cleanup";
import { resetReviewDraftStore, useReviewDraftStore, addReviewDraftComment } from "@/review/store";
import { editorContextText } from "@/otto/editor/context-attachment";
import {
  saveSearchNote,
  removeSearchNote,
  searchDraftKey,
  searchNoteFile,
} from "@/otto/editor/search-drafts";
import { onCheckoutBranch, publishDiffReview } from "./review-continuity";

const match = { file: "src/main.ts", line: 17, column: 2, preview: "const x = 0", length: 1 };
const context = { hostId: "server", workspaceId: "workspace:1", root: "/repo" };
const key = searchDraftKey(context, "feature/a");
function items(scope = "scope") {
  return useWorkspaceAttachmentsStore.getState().attachmentsByScope[scope] ?? [];
}
function review(id: string): Extract<WorkspaceComposerAttachment, { kind: "review" }> {
  return {
    kind: "review",
    reviewDraftKey: id,
    commentCount: 1,
    attachment: {
      type: "review",
      mimeType: "application/paseo-review",
      cwd: "/repo",
      mode: "base",
      baseRef: "main",
      comments: [],
    },
  };
}
function searchNote() {
  const value = items().find((item) => item.kind === "editor_context");
  if (!value?.searchDraft) throw new Error("Missing saved search note");
  return value;
}
afterEach(() => {
  resetWorkspaceAttachmentsStore();
  resetReviewDraftStore();
});
describe("Otto review continuity", () => {
  it("maps host results to old repository paths without merging siblings", () => {
    expect(searchNoteFile("C:\\Repo", "C:\\Repo\\src\\file.ts")).toBe("src/file.ts");
    expect(searchNoteFile("/repo/", "/repo/src/file.ts")).toBe("src/file.ts");
    expect(searchNoteFile("/repo", "src/file.ts")).toBe("src/file.ts");
    expect(searchNoteFile("/repo", "/repo-2/src/file.ts")).not.toBe("src/file.ts");
    expect(searchNoteFile("/repo", "/repo/other/file.ts")).not.toBe("src/file.ts");
  });
  it("excludes other branches from the composer while retaining both kinds of draft", () => {
    saveSearchNote("scope", key, match, undefined, "Feature note");
    publishDiffReview(
      "scope",
      review(
        "review:server=server:workspace=workspace%3A1:branch=feature%2Fa:mode=base:base=main:ignoreWhitespace=false",
      ),
    );
    expect(onCheckoutBranch(items(), undefined)).toHaveLength(0);
    expect(onCheckoutBranch(items(), null)).toHaveLength(0);
    expect(onCheckoutBranch(items(), "feature/a-2")).toHaveLength(0);
    expect(onCheckoutBranch(items(), "feature/a")).toHaveLength(2);
  });
  it("looks up released branch and detached search keys without aliasing other workspaces", () => {
    expect(key).toBe("search-note:server=server:workspace=workspace%3A1:branch=feature%2Fa");
    expect(searchDraftKey({ ...context, workspaceId: null, root: "/repo/" }, "HEAD")).toBe(
      "search-note:server=server:cwd=%2Frepo:branch=",
    );
    expect(searchDraftKey(context, "feature/b")).not.toBe(key);
    expect(searchDraftKey({ ...context, workspaceId: "workspace:2" }, "feature/a")).not.toBe(key);
  });
  it("publishing and unmounting a diff leaves unrelated attachments and newer reviews intact", () => {
    saveSearchNote("scope", key, match, undefined, "Keep");
    const note = searchNote();
    publishDiffReview("scope", null);
    expect(items()).toEqual([note]);
    const first = publishDiffReview("scope", review("first"));
    const second = review("second");
    const last = publishDiffReview("scope", second);
    first?.();
    expect(items()).toEqual([note, second]);
    saveSearchNote("scope", key, match, note.searchDraft!.comment, "Edited");
    last?.();
    expect(items()).toEqual([searchNote()]);
    expect(searchNote().note).toBe("Edited");
  });
  it("keeps the new edit if the original is acknowledged late and sends no local receipt", () => {
    const previous = addReviewDraftComment({
      key,
      comment: { filePath: match.file, lineNumber: 17, side: "new", body: "0.9" },
    });
    saveSearchNote("scope", key, match, previous, "First");
    const sent = searchNote();
    expect(editorContextText(sent).text).toContain("First");
    expect(JSON.stringify(editorContextText(sent))).not.toContain(key);
    saveSearchNote("scope", key, match, sent.searchDraft!.comment, "Second");
    removeSentContextAttachments([sent]);
    expect(searchNote().note).toBe("Second");
    expect(useReviewDraftStore.getState().drafts[key]).toMatchObject([
      { id: previous.id, body: "Second" },
    ]);
    removeSentContextAttachments([searchNote()]);
    expect(items()).toEqual([]);
    expect(useReviewDraftStore.getState().drafts[key]).toEqual([]);
  });
  it("deletes only the selected saved note", () => {
    saveSearchNote("scope", key, match, undefined, "First");
    const one = searchNote();
    saveSearchNote("scope", key, { ...match, line: 18 }, undefined, "Second");
    removeSearchNote("scope", key, one.searchDraft!.comment);
    expect(searchNote().note).toBe("Second");
    expect(useReviewDraftStore.getState().drafts[key]).toMatchObject([{ body: "Second" }]);
  });
});
