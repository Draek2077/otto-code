import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  // OTTO(website): match the site build's alias scope.
  plugins: [
    tsConfigPaths({ projects: [fileURLToPath(new URL("./tsconfig.json", import.meta.url))] }),
  ],
  test: {
    alias: {
      // `cloudflare:workers` only exists inside the Workers runtime; point it
      // at a mutable stub so handler modules load under plain vitest.
      "cloudflare:workers": fileURLToPath(
        new URL("./src/test-stubs/cloudflare-workers.ts", import.meta.url),
      ),
    },
  },
});
