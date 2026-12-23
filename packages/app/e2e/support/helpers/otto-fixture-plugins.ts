import type { Page } from "@playwright/test";
import { ottoBuiltinPlugins } from "../../../../server/src/server/otto/builtin-plugins";

// Seed only shipped plugins for explicitly provisioned hosts. Routed hosts
// can be discovered on the first page load, before a test can edit storage.
export async function seedFixturePlugins(page: Page, ids: string[]) {
  const origin = `http://localhost:${process.env.E2E_METRO_PORT}`;
  const input = { origin, ids, plugins: ottoBuiltinPlugins };
  function seed(options: typeof input) {
    if (window.top !== window || location.origin !== options.origin) return;
    const key = "@otto:plugin-execution-approvals";
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    for (const id of options.ids) {
      const marker = `@otto:e2e-seeded-plugins:${id}`;
      if (sessionStorage.getItem(marker)) continue;
      if (!Object.hasOwn(saved, id)) {
        saved[id] = Object.fromEntries(options.plugins.map((plugin) => [plugin, "approved"]));
      }
      sessionStorage.setItem(marker, "1");
    }
    localStorage.setItem(key, JSON.stringify(saved));
  }
  if (page.url() === "about:blank") {
    await page.addInitScript(seed, input);
  } else {
    await page.evaluate(seed, input);
  }
}
