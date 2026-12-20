import { describe, expect, it } from "vitest";
import { createRecordingCoreRegistries } from "@/core-actions/testing";
import { buildShortcutSections } from "@/core-actions/internal/sections";
import { buildEditorKeyBindings } from "./bindings";
function buildEffectiveBindings(overrides: Record<string, string | null> = {}) {
  return createRecordingCoreRegistries(overrides).keybindings.getBindings();
}
function match(focusScope: "other" | "code-editor" | "markdown-editor") {
  const core = createRecordingCoreRegistries();
  core.keybindings.dispatchKeyDown(
    {
      key: "b",
      code: "KeyB",
      ctrlKey: true,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
    },
    { isMac: false, usesDesktopBindings: true, focusScope, commandCenterOpen: false },
  );
  return core.ranIds()[0];
}
describe("editor shortcuts through the existing Settings registry", () => {
  it("keeps general navigation outside the editor and gives the focused Markdown command priority", () => {
    expect(match("other")).toBe("paseo/sidebar.toggle.left");
    expect(match("code-editor")).toBe("otto/editor.goToDefinition");
    expect(match("markdown-editor")).toBe("otto/editor.markdown.bold");
    const sections = buildShortcutSections({
      bindings: buildEffectiveBindings(),
      translate: (key) => key,
      platform: { isMac: false, usesDesktopBindings: true },
    });
    expect(
      sections.find((section) => section.id === "editor")?.rows.map((row) => row.id),
    ).toContain("otto/editor.renameSymbol");
  });
  it("retains old binding identities, unassignment, function-key aliases and every step of a rebound chord", () => {
    const keys = buildEditorKeyBindings(
      buildEffectiveBindings({ "editor-save-mod-s": "Ctrl+K Ctrl+S", "editor-find-mod-f": null }),
    );
    expect(keys).toContainEqual({ action: "save", key: "Ctrl-k Ctrl-s" });
    expect(keys.some((binding) => binding.action === "find")).toBe(false);
    expect(keys).toContainEqual({ action: "goToDefinition", key: "F12" });
  });
  it("honors a chord prefix without giving CodeMirror a conflicting regular key", () => {
    const keys = buildEditorKeyBindings(buildEffectiveBindings({ "editor-save-mod-s": "Mod+B X" }));
    expect(keys).toContainEqual({ action: "save", key: "Mod-b x" });
    expect(keys.some((binding) => binding.key === "Mod-b")).toBe(false);
  });
  it("uses the app platform for Mod and leaves Paseo Find-next available", () => {
    const mac = buildEditorKeyBindings(undefined, { isMac: true });
    const other = buildEditorKeyBindings(undefined, { isMac: false });
    expect(mac).toContainEqual({ action: "find", key: "Meta-f" });
    expect(mac.some((binding) => binding.key === "Ctrl-f")).toBe(false);
    expect(other).toContainEqual({ action: "find", key: "Ctrl-f" });
    expect(other).toContainEqual({ action: "goToLine", key: "Alt-g" });
    expect(other.some((binding) => binding.key === "Ctrl-g")).toBe(false);
    expect(
      buildEditorKeyBindings(buildEffectiveBindings({ "editor-find-mod-f": "Ctrl+F" }), {
        isMac: true,
      }),
    ).toContainEqual({ action: "find", key: "Ctrl-f" });
  });
});
