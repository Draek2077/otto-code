import type { Theme } from "@/styles/theme";

// Retain 0.9.35's context-pressure bands using the theme's semantic status hues.
export function contextUsageProgressColor(
  percentage: number | null,
  colors: Theme["colors"],
): string {
  if (percentage === null) return colors.foregroundMuted;
  if (percentage >= 60) return colors.statusDanger;
  if (percentage >= 40) return colors.statusWarning;
  return colors.statusSuccess;
}
