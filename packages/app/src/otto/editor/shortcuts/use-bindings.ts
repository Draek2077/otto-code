import { useMemo } from "react";
import { useKeybindings } from "@/keyboard";
import { buildEditorKeyBindings } from "./bindings";
import { getShortcutOs } from "@/utils/shortcut-platform";
export function useEditorKeyBindings() {
  const bindings = useKeybindings();
  return useMemo(
    () =>
      buildEditorKeyBindings(bindings, {
        isMac: getShortcutOs() === "mac",
      }),
    [bindings],
  );
}
