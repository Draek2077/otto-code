import type { KeybindingInput } from "@/keyboard";
import { EDITOR_SHORTCUT_BINDINGS, EDITOR_SHORTCUT_COMMANDS } from "./definitions";

// Keep the original binding IDs so saved overrides also reach native CodeMirror.
export const editorKeybindings: KeybindingInput[] = EDITOR_SHORTCUT_BINDINGS.map((binding) => ({
  id: binding.id,
  actionId: `otto/${binding.action}`,
  combo: binding.combo,
  when: {
    focusScope:
      binding.when.focusScope === "markdown-editor"
        ? "markdown-editor"
        : ["code-editor", "markdown-editor"],
    commandCenter: false,
  },
}));
export const editorShortcutSections = [
  { id: "editor", title: "File Editor" },
  { id: "markdown-editor", title: "Markdown Editor" },
].map((section) => ({
  id: section.id,
  title: section.title,
  rows: EDITOR_SHORTCUT_BINDINGS.flatMap((binding) =>
    "help" in binding && binding.help.section === section.id
      ? [{ actionId: `otto/${binding.action}`, label: binding.help.label }]
      : [],
  ),
}));
export const editorActions = editorShortcutSections.flatMap(({ rows }) =>
  rows.map(({ actionId, label }) => ({
    id: actionId,
    title: label,
    context: "workspace" as const,
  })),
);
export const editorActionIds = editorActions.map((action) => action.id);

export function editorCommand(actionId: string) {
  if (!actionId.startsWith("otto/editor.")) return undefined;
  return EDITOR_SHORTCUT_COMMANDS[actionId.slice("otto/".length)];
}
