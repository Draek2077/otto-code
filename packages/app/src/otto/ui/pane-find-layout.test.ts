import { expect, it } from "vitest";
import { shouldStackPaneFind } from "./pane-find-layout";

it("stacks Find in a split pane and restores the regular layout at full width", () => {
  for (const canReplace of [true, false]) {
    expect(shouldStackPaneFind(123, 20, canReplace)).toBe(true);
    expect(shouldStackPaneFind(340, 20, canReplace)).toBe(false);
    expect(shouldStackPaneFind(340, 44, canReplace)).toBe(false);
  }
});

it("reserves room for replacement labels and larger touch targets", () => {
  expect(shouldStackPaneFind(264, 20, false)).toBe(false);
  expect(shouldStackPaneFind(264, 20, true)).toBe(true);
  expect(shouldStackPaneFind(264, 44, false)).toBe(true);
});
