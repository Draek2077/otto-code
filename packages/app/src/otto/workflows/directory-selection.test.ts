import { expect, it } from "vitest";
import { workflowDirectorySelection } from "./directory-selection";

const standalone = { id: "standalone", projectId: null };
const owned = { id: "workspace", projectId: "owner" };

it("requires a deliberate project and execution workspace for a standalone panel", () => {
  expect(workflowDirectorySelection(true, standalone, "")).toEqual({
    projectId: "",
    workspaceId: "",
    showProjectPicker: true,
  });
  expect(workflowDirectorySelection(true, standalone, "chosen")).toEqual({
    projectId: "chosen",
    workspaceId: "",
    showProjectPicker: true,
  });
});

it("retains ownership for an assigned panel and rejects mismatched execution targets", () => {
  expect(workflowDirectorySelection(true, owned, "previous")).toEqual({
    projectId: "owner",
    workspaceId: "workspace",
    showProjectPicker: false,
  });
  expect(workflowDirectorySelection(false, owned, "chosen")).toEqual({
    projectId: "chosen",
    workspaceId: "",
    showProjectPicker: true,
  });
  expect(workflowDirectorySelection(false, undefined, "chosen")).toEqual({
    projectId: "chosen",
    workspaceId: "",
    showProjectPicker: true,
  });
});
