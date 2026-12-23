import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const CANONICAL_SVG = readFileSync(
  path.resolve(import.meta.dirname, "../../../../../branding/otto-icon.svg"),
  "utf8",
);
// OTTO(identity): the upstream component names both draw the installed Otto mark.
function expectOttoMark(markup: string, color: string) {
  const glyphs = (svg: string) => svg.match(/<(?:circle|line)\b[^>]*>/g) ?? [];
  const expected = glyphs(CANONICAL_SVG);
  const rendered = glyphs(markup);
  expect(expected).toHaveLength(8);
  expect(rendered).toHaveLength(expected.length);
  expect(markup).toContain('viewBox="0 0 512 512"');
  for (const [index, shape] of expected.entries()) {
    const actual = rendered[index];
    expect(actual).toMatch(shape.startsWith("<circle") ? /^<circle/ : /^<line/);
    for (const attribute of shape.matchAll(/\b(?:cx|cy|r|x[12]|y[12])="[^"]+"/g)) {
      expect(actual).toContain(attribute[0]);
    }
    if (shape.includes('fill="currentColor"')) {
      expect(actual).toContain(`fill="${color}"`);
    } else {
      expect(actual).toContain(`stroke="${color}"`);
      expect(actual).toContain('stroke-width="28"');
    }
  }
}

async function renderWebProbe(contents: string) {
  const { outputFiles } = await build({
    stdin: {
      contents,
      resolveDir: path.resolve(import.meta.dirname, "../../.."),
      loader: "jsx",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    mainFields: ["browser", "module", "main"],
    conditions: ["browser"],
    resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".js", ".json"],
    alias: { "react-native": "react-native-web", "@": path.resolve(import.meta.dirname, "../..") },
    jsx: "automatic",
    define: { __DEV__: "true", "process.env.NODE_ENV": '"development"' },
  });
  return spawnSync(process.execPath, ["-"], {
    input: outputFiles[0].text,
    encoding: "utf8",
  });
}

describe("PaseoLogo", () => {
  it("renders the canonical Otto mark and tracks theme foreground color", async () => {
    const result = await renderWebProbe(`
      import React from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { StyleSheet, UnistylesRuntime } from "react-native-unistyles";
      import { PaseoLogo } from "./src/components/icons/paseo-logo";

      StyleSheet.configure({
        themes: {
          light: { colors: { foreground: "#111111" } },
          dark: { colors: { foreground: "#eeeeee" } },
        },
        settings: { initialTheme: "light" },
      });

      const explicit = renderToStaticMarkup(<PaseoLogo size={24} color="#123456" />);
      const light = renderToStaticMarkup(<PaseoLogo size={32} />);
      UnistylesRuntime.setTheme("dark");
      const dark = renderToStaticMarkup(<PaseoLogo size={32} />);
      console.log(JSON.stringify({ explicit, light, dark }));
    `);

    expect(result.status, result.stderr).toBe(0);
    const rendered = JSON.parse(result.stdout) as {
      explicit: string;
      light: string;
      dark: string;
    };

    expect(rendered.explicit).toContain('width="24"');
    expect(rendered.explicit).toContain('height="24"');
    expect(rendered.light).toContain('width="32"');
    expectOttoMark(rendered.explicit, "#123456");
    expectOttoMark(rendered.light, "#111111");
    expectOttoMark(rendered.dark, "#eeeeee");
  });

  it("uses the same Otto artwork and theme foreground in the lockup", async () => {
    const result = await renderWebProbe(`
      import React from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { StyleSheet, UnistylesRuntime } from "react-native-unistyles";
      import { PaseoLockup } from "./src/components/icons/paseo-logo";

      StyleSheet.configure({
        themes: {
          light: { colors: { foreground: "#111111" } },
          dark: { colors: { foreground: "#eeeeee" } },
        },
        settings: { initialTheme: "light" },
      });

      const explicit = renderToStaticMarkup(<PaseoLockup height={22} color="#123456" />);
      const light = renderToStaticMarkup(<PaseoLockup height={22} />);
      UnistylesRuntime.setTheme("dark");
      const dark = renderToStaticMarkup(<PaseoLockup height={22} />);
      console.log(JSON.stringify({ explicit, light, dark }));
    `);

    expect(result.status, result.stderr).toBe(0);
    const rendered = JSON.parse(result.stdout) as {
      explicit: string;
      light: string;
      dark: string;
    };

    expect(rendered.explicit).toContain('width="22"');
    expect(rendered.explicit).toContain('height="22"');
    expectOttoMark(rendered.explicit, "#123456");
    expectOttoMark(rendered.light, "#111111");
    expectOttoMark(rendered.dark, "#eeeeee");
  });
});
