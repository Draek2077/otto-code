import { useCallback } from "react";
import GitBranch from "lucide-react-native/icons/git-branch";
import { withUnistyles } from "react-native-unistyles";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { useHostFeature } from "@/runtime/host-features";
import { openWorkspaceLifecyclePicker } from "./lifecycle-picker";

const ThemedGitBranch = withUnistyles(GitBranch);
const leadingIcon = <ThemedGitBranch size={14} uniProps={mutedIconColorMapping} />;

export function ReopenWorktreeMenuItem({
  surface,
  settingsTarget,
  testID,
}: {
  surface: "context" | "dropdown";
  settingsTarget: { serverId: string; projectId: string } | null;
  testID: string;
}) {
  // COMPAT(ottoWorkspaceLifecycle): added v0.10.0; remove after 2027-05-20.
  const canReopen = useHostFeature(settingsTarget?.serverId, "ottoWorkspaceLifecycle");
  const reopen = useCallback(() => {
    if (settingsTarget) openWorkspaceLifecyclePicker({ kind: "reopen", ...settingsTarget });
  }, [settingsTarget]);
  if (!canReopen) return null;
  const Item = surface === "context" ? ContextMenuItem : DropdownMenuItem;
  return (
    <Item testID={testID} leading={leadingIcon} onSelect={reopen}>
      Reopen worktree…
    </Item>
  );
}
