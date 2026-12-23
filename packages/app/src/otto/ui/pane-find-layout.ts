/** Measure the widget inside its pane, including the tighter desktop split case. */
export function shouldStackPaneFind(width: number, controlSize: number, canReplace: boolean) {
  // Reserve a readable query and the field, widget, and button spacing.
  const field = 64 + 50;
  const matchesAndNavigation = 48 + 3 * controlSize;
  const actions = canReplace
    ? controlSize + Math.max(matchesAndNavigation, 152) // Disclosure and the wider of the two rows.
    : matchesAndNavigation;
  return width < field + actions;
}
