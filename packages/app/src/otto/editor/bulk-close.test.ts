import { expect, it, vi } from "vitest";
import { setPanelInstanceAttributes } from "@/panels/panel-instance-attributes";
import { workspaceRef } from "@/workspace/ref";
import { prepareEditorBulkClose } from "./bulk-close";

it("asks only the matching workspace's external buffers, even when marked unmodified", async () => {
  const workspace = workspaceRef("server", "alpha");
  const other = workspaceRef("server", "beta");
  const first = vi.fn(async () => true);
  const veto = vi.fn(async () => false);
  const untouched = vi.fn(async () => true);
  const owners = [
    { workspace, tabId: "first", beforeClose: first },
    { workspace, tabId: "second", beforeClose: veto },
    { workspace, tabId: "third", beforeClose: untouched },
    { workspace: other, tabId: "second", beforeClose: untouched },
  ];
  try {
    for (const owner of owners) {
      setPanelInstanceAttributes(owner, { modified: false, beforeClose: owner.beforeClose });
    }
    expect(await prepareEditorBulkClose(workspace.key, owners.slice(0, 3))).toBe(false);
    expect(first).toHaveBeenCalledOnce();
    expect(veto).toHaveBeenCalledOnce();
    expect(untouched).not.toHaveBeenCalled();
  } finally {
    for (const owner of owners) setPanelInstanceAttributes(owner, { modified: false });
  }
});
