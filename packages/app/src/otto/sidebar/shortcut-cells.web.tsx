import type { CSSProperties } from "react";
import { SIDEBAR_TWO_COLUMN_MIN_WIDTH } from "./navigation-layout";
import type { ShortcutCellsProps } from "./shortcut-cells";

// Size the tracks on the first layout. Waiting for onLayout moves the workspace
// actions under a stationary pointer when shortcuts first appear or resize.
const grid: CSSProperties = {
  display: "grid",
  flex: 1,
  minWidth: 0,
  rowGap: 2,
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, max(50%, ${SIDEBAR_TWO_COLUMN_MIN_WIDTH / 2}px)), 1fr))`,
};
const cell: CSSProperties = { minWidth: 0 };

export function ShortcutCells({ items }: ShortcutCellsProps) {
  return (
    <div style={grid} data-testid="sidebar-shortcuts-grid">
      {items.map((item) => (
        <div key={item.key} style={cell}>
          {item.content}
        </div>
      ))}
    </div>
  );
}
