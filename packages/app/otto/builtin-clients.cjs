const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");
const { ottoBuiltinPlugins } = require("../../server/src/server/otto/builtin-plugin-ids.ts");

// Build only reviewed first-party entrypoints from this checkout. The host can
// advertise a capability, but it cannot supply the executable for that ID.
function prepareOttoBuiltinClients() {
  const root = path.resolve(__dirname, "../../../plugins");
  const target = path.resolve(__dirname, "../.expo/otto-builtin-clients.json");
  const entries = {};
  const clients = {};
  for (const id of ottoBuiltinPlugins) {
    clients[id] = "";
    if (id !== "otto-editor" && id !== "otto-terminal") {
      entries[id] = `${id}/index.client.tsx`;
    }
  }
  const result = buildSync({
    absWorkingDir: root,
    entryPoints: entries,
    outdir: "out",
    write: false,
    bundle: true,
    packages: "external",
    platform: "neutral",
    format: "cjs",
    jsx: "automatic",
    target: "es2020",
    supported: { "async-await": false },
    loader: { ".svg": "text" },
  });
  for (const output of result.outputFiles) {
    // Match the plugin runtime's CommonJS factory and Hermes getter binding
    // workaround in server/plugins/compiler-build.ts.
    const code = output.text.replaceAll("get: () => from[key]", "get: ((k) => () => from[k])(key)");
    clients[path.basename(output.path, ".js")] =
      `(function(require) {\nconst module = { exports: {} };\nconst exports = module.exports;\n${code}\nreturn module.exports;\n})`;
  }
  const content = JSON.stringify(clients);
  if (fs.existsSync(target) && fs.readFileSync(target, "utf8") === content) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

module.exports = { prepareOttoBuiltinClients };
