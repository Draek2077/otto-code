import { useCallback } from "react";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useFileExplorerActions } from "@/hooks/use-file-explorer-actions";
import { openExplorerSidebarView } from "@/workspace-tabs/explorer-sidebar";
import { workspaceRef } from "@/workspace/ref";

export function useTerminalDirectory(input: {
  serverId: string;
  workspaceId: string;
  root: string | null;
  isGit: boolean;
}) {
  const { serverId, workspaceId, root } = input;
  const workspace = workspaceRef(serverId, workspaceId);
  const isCompact = useIsCompactFormFactor();
  const { revealDirectory } = useFileExplorerActions({
    workspace,
    workspaceRoot: root,
  });
  return useCallback(
    (directory: string) => {
      if (!root) return;
      void revealDirectory(directory);
      openExplorerSidebarView({
        isCompact,
        workspaceKey: workspace.key,
        view: "files",
      });
    },
    [isCompact, revealDirectory, root, workspace.key],
  );
}
