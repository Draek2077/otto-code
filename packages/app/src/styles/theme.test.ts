// OTTO(themes): released light and dark palettes use the normal theme catalog.
import { describe, expect, it } from "vitest";
import { darkTheme, FONT_SIZE, getNextThemePreference, lightTheme, THEME_OPTIONS } from "./theme";

describe("Typography scale", () => {
  it("names 14px as the default interface tier", () => {
    expect(FONT_SIZE).toEqual({
      code: 12,
      content: 15,
      sm: 12,
      base: 14,
      lg: 16,
      xl: 18,
      "2xl": 20,
      "3xl": 22,
      "4xl": 26,
    });
  });
});

describe("Theme catalog", () => {
  it("owns the picker and shortcut order", () => {
    expect(THEME_OPTIONS.map((option) => option.name)).toEqual([
      "light",
      "dark",
      "auto",
      "daylight",
      "meadow",
      "terracotta",
      "horizon",
      "powder",
      "pastel",
      "ivory",
      "twilight",
      "evergreen",
      "zinc",
      "midnight",
      "claude",
      "ghostty",
      "cyberpunk",
      "obsidian",
    ]);
    for (const option of THEME_OPTIONS) {
      if (option.name === "auto") continue;
      const expected =
        option.name === "ivory" || option.name === "obsidian"
          ? option.theme.colors.surface0
          : option.theme.colors.accent;
      expect(option.swatch).toBe(expected); // OTTO(theme-swatch)
    }
    expect(getNextThemePreference("dark")).toBe("auto");
    expect(getNextThemePreference("obsidian")).toBe("light");
  });
});

describe("Sidebar interaction surfaces", () => {
  it("keeps Light hover and selection darker than the sidebar surface", () => {
    expect(lightTheme.colors.surfaceSidebarHover).toBe(lightTheme.colors.surface3);
    expect(lightTheme.colors.surfaceSidebarSelected).toBe(lightTheme.colors.surface4);
    expect(lightTheme.colors.surfaceSidebarSelected).not.toBe(lightTheme.colors.surfaceSidebar);
  });

  it("derives Dark hover and selection from the first two raised surfaces", () => {
    expect(darkTheme.colors.surfaceSidebarHover).toBe(darkTheme.colors.surface1);
    expect(darkTheme.colors.surfaceSidebarSelected).toBe(darkTheme.colors.surface2);
  });
});

describe("Built-in light theme", () => {
  it("preserves its authored aliases and terminal contrast through the semantic builder", () => {
    expect(lightTheme.colors).toMatchObject({
      primary: "#18181b",
      primaryForeground: "#fafafa",
      destructiveForeground: "#ffffff",
      successForeground: "#ffffff",
      terminal: {
        black: "#1a1a1e",
        brightBlack: "#3f3f46",
      },
    });
  });
});
