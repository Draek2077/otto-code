import { expect, test } from "vitest";
import type { Metafile } from "esbuild";
import { collectStaticImportGraph } from "../../../../scripts/test-support/static-import-graph.mts";

test("keeps daemon-client APIs out of the server public entry", async () => {
  const serverExports = await import("./exports.js");

  expect(serverExports.createPaseoDaemon).toBeTypeOf("function");
  expect(serverExports.resolvePaseoHome).toBeTypeOf("function");

  for (const name of [
    "DaemonClient",
    "DaemonClientConfig",
    "ConnectionState",
    "DaemonEvent",
    "WebSocketFactory",
    "WebSocketLike",
  ]) {
    expect(serverExports).not.toHaveProperty(name);
  }
});

// Keep the emitted dependency tree intact: production runs unbundled modules,
// so tree-shaking must not hide the cost of an unused re-export.
test.each([
  ["desktop daemon management", "../../../desktop/src/daemon/daemon-manager.ts"],
  ["supervisor", "../../scripts/supervisor-entrypoint.ts"],
  ["daemon control", "@getpaseo/server/daemon-control"],
  ["daemon files", "@getpaseo/server/daemon-files"],
  ["configuration without the session admission resolver", "@getpaseo/server/configuration"],
])("%s does not load the daemon runtime or wire schemas", async (_name, entry) => {
  const inputs = await runtimeDependencies(entry);
  expect(inputs.filter((file) => /\/(?:bootstrap|messages)\.[jt]s$/.test(file))).toEqual([]);
});

test("daemon-files stays zero-Zod at startup and excludes runtime internals", async () => {
  const staticGraph = await runtimeGraph("@getpaseo/server/daemon-files", {
    staticOnly: true,
  });
  expect(
    staticGraph.inputs.filter((file) => /(?:persisted-config|tree-kill|\/zod\/)/.test(file)),
  ).toEqual([]);
  expect(
    staticGraph.externals.filter(
      (specifier) =>
        specifier === "zod" || specifier.startsWith("zod/") || specifier === "tree-kill",
    ),
  ).toEqual([]);

  const runtimeInputs = await runtimeDependencies("@getpaseo/server/daemon-files");
  expect(
    runtimeInputs.filter((file) =>
      /\/(?:bootstrap|messages|terminal-worker-reaper)\.ts$/.test(file),
    ),
  ).toEqual([]);
});

test("daemon-control stays zero-Zod and excludes persisted-config and terminal-worker-reaper", async () => {
  const { inputs, externals } = await runtimeGraph("@getpaseo/server/daemon-control", {
    staticOnly: true,
  });
  expect(
    inputs.filter((file) =>
      /(?:persisted-config|terminal-worker-reaper|tree-kill|\/zod\/)/.test(file),
    ),
  ).toEqual([]);
  expect(
    externals.filter(
      (specifier) =>
        specifier === "zod" || specifier.startsWith("zod/") || specifier === "tree-kill",
    ),
  ).toEqual([]);
});

test("CLI command registration does not load the daemon implementation", async () => {
  const inputs = await runtimeDependencies("../../../cli/src/cli.ts");
  expect(
    // OTTO(brain): Brain has its own service/session module. Guard the daemon modules specifically.
    inputs.filter((file) =>
      /\/server\/(?:agent\/)?(?:bootstrap|agent-manager|session)\.[jt]s$/.test(file),
    ),
  ).toEqual([]);
});

async function runtimeGraph(
  entry: string,
  options: { staticOnly?: boolean } = {},
): Promise<{ inputs: string[]; externals: string[] }> {
  const { build } = await import("esbuild");
  const { fileURLToPath } = await import("node:url");
  const { isAbsolute } = await import("node:path");
  const externals = new Set<string>();
  const result = await build({
    stdin: {
      contents: `import ${JSON.stringify(entry.startsWith("@") ? entry : fileURLToPath(new URL(entry, import.meta.url)))};`,
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    },
    outdir: options.staticOnly ? "/tmp/paseo-exports-graph-check" : undefined,
    splitting: options.staticOnly ?? false,
    bundle: true,
    write: false,
    metafile: true,
    treeShaking: false,
    platform: "node",
    // Server unit CI builds dependency workspaces, then tests server source.
    conditions: ["source"],
    format: "esm",
    logLevel: "silent",
    plugins: [
      {
        name: "external-vendors",
        setup(builder) {
          builder.onResolve({ filter: /^[^./]/ }, ({ path }) => {
            if (!isAbsolute(path) && !path.startsWith("@getpaseo/")) {
              externals.add(path);
              return { path, external: true };
            }
          });
        },
      },
    ],
  });
  if (options.staticOnly) {
    const entryOutKey = Object.keys(result.metafile.outputs).find((key) =>
      key.endsWith("stdin.js"),
    );
    if (!entryOutKey) throw new Error("stdin.js output missing");
    const graph = collectStaticImportGraph(result.metafile, entryOutKey);
    expect(graph.inputs.length).toBeGreaterThan(1);
    return graph;
  }
  const inputs = Object.keys(result.metafile.inputs);
  expect(inputs.length).toBeGreaterThan(1);
  return { inputs, externals: [...externals] };
}

async function runtimeDependencies(entry: string): Promise<string[]> {
  return (await runtimeGraph(entry)).inputs;
}

// OTTO(test): account for lazy Brain commands while retaining eager Paseo import checks.
/** A deferred import is present in bundle metadata but is not evaluated by
 * registration. Static imports/re-exports remain counted without tree shaking. */
function eagerRuntimeInputs(metafile: Metafile): string[] {
  const pending = Object.values(metafile.outputs).flatMap((output) =>
    output.entryPoint ? [output.entryPoint] : [],
  );
  const loaded = new Set<string>();
  while (pending.length) {
    const file = pending.pop();
    if (!file || loaded.has(file)) continue;
    loaded.add(file);
    for (const entry of metafile.inputs[file]?.imports ?? []) {
      if (!entry.external && entry.kind !== "dynamic-import") pending.push(entry.path);
    }
  }
  return [...loaded];
}

test("the import-cost check retains unused re-exports while excluding explicit deferred operations", async () => {
  const { build } = await import("esbuild");
  const result = await build({
    stdin: { contents: 'export * from "eager"; export const run = () => import("deferred");' },
    bundle: true,
    write: false,
    metafile: true,
    treeShaking: false,
    format: "esm",
    plugins: [
      {
        name: "import-cost-fixture",
        setup(builder) {
          builder.onResolve({ filter: /^(eager|deferred)$/ }, ({ path }) => ({
            path,
            namespace: "import-cost-fixture",
          }));
          builder.onLoad({ filter: /.*/, namespace: "import-cost-fixture" }, () => ({
            contents: "export const value = 1;",
            loader: "js",
          }));
        },
      },
    ],
  });
  expect(Object.keys(result.metafile.inputs)).toContain("import-cost-fixture:deferred");
  const eager = eagerRuntimeInputs(result.metafile);
  expect(eager).toContain("import-cost-fixture:eager");
  expect(eager).not.toContain("import-cost-fixture:deferred");
});
