import { useState, useMemo, useCallback } from "react";
import { Text } from "react-native";
import { Button } from "@/components/ui/button";
import { DocumentNoteEditor } from "./markdown/annotations";
import { buildWorkspaceAttachmentScopeKey } from "@/attachments/workspace-attachments-store";
import { useReviewDraftStore, type ReviewDraftComment } from "@/review/store";
import { saveSearchNote, removeSearchNote, searchNoteFile } from "./search-drafts";
import type { EditorSearchPort } from "./workspace-ports";
import type { EditorSearchResult } from "@getpaseo/plugin/otto/editor";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";

/** Search notes capture only the host-returned source window, never an invented
 * diff hunk. They coexist with Changes and document review attachments. */
type Match = EditorSearchResult["matches"][number];
export function EditorSearchNote({
  surface,
  match,
  draftKey,
}: {
  surface: EditorSearchPort;
  match: Match;
  draftKey: string;
}) {
  const { hostId, root, workspaceId } = surface.contextScope;
  const scope = buildWorkspaceAttachmentScopeKey({ serverId: hostId, cwd: root, workspaceId });
  const drafts = useReviewDraftStore((state) => state.drafts[draftKey]);
  const file = searchNoteFile(root, match.file);
  const notes = drafts?.filter(
    (item) =>
      item.lineNumber === match.line &&
      item.side === "new" &&
      searchNoteFile(root, item.filePath) === file,
  );
  if (!notes?.length) return <Note scope={scope} draftKey={draftKey} match={match} />;
  return (
    <>
      {notes.map((note) => (
        <Note key={note.id} scope={scope} draftKey={draftKey} match={match} note={note} />
      ))}
    </>
  );
}

function Note({
  scope,
  draftKey,
  match,
  note,
}: {
  scope: string;
  draftKey: string;
  match: Match;
  note?: ReviewDraftComment;
}) {
  const [open, setOpen] = useState(false),
    active = useRetainedPanelActive(),
    visible = useAppVisible();
  const target = useMemo(
    () => ({ title: `${match.file}:${match.line}`, excerpt: match.preview }),
    [match],
  );
  const show = useCallback(() => setOpen(true), []),
    close = useCallback(() => setOpen(false), []);
  const save = useCallback(
    (_target: typeof target, text: string) => saveSearchNote(scope, draftKey, match, note, text),
    [scope, draftKey, match, note],
  );
  const remove = useCallback(() => {
    if (note) removeSearchNote(scope, draftKey, note);
  }, [scope, draftKey, note]);
  return (
    <>
      <Button variant="ghost" size="xs" onPress={show}>
        {note ? "Edit search note" : "Comment on result"}
      </Button>
      {note ? <Text numberOfLines={3}>{note.body}</Text> : null}
      {open && active && visible ? (
        <DocumentNoteEditor
          target={target}
          initial={note?.body ?? ""}
          save={save}
          remove={remove}
          close={close}
        />
      ) : null}
    </>
  );
}
