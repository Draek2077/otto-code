import {
  cpSync,
  realpathSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";

// OTTO(dev-isolation): never infer an installed home, even for a worktree setup.
function isWithin(parent, child) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

// Resolve existing parents too. A new target beneath a junction or symlink can
// otherwise appear to be inside the checkout while actually using an installed home.
function physicalPath(candidate) {
  const resolved = resolve(candidate);
  if (existsSync(resolved)) return realpathSync(resolved);
  const parent = dirname(resolved);
  if (parent === resolved) throw new Error("Cannot resolve the development home.");
  return join(physicalPath(parent), basename(resolved));
}

export function assertDevHomeDestination(target) {
  if (!target) throw new Error("A development home is required.");
  const to = physicalPath(target);
  for (const name of [".otto", ".paseo"]) {
    const installed = physicalPath(join(homedir(), name));
    if (isWithin(installed, to) || isWithin(to, installed)) {
      throw new Error("Development seeding cannot modify an installed home or its parent.");
    }
  }
  if (isWithin(to, physicalPath(process.cwd())) || existsSync(join(to, ".git"))) {
    throw new Error("The development home cannot be the checkout directory or its parent.");
  }
  return to;
}

export function seedPaseoHome(source, target) {
  if (!source || !target)
    throw new Error("A seed source and a checkout-local destination are required.");
  if (!existsSync(source)) {
    console.log(`  Seed:    skipped (${source} missing)`);
    return;
  }

  const from = realpathSync(source);
  const to = assertDevHomeDestination(target);
  if (!relative(from, to)) {
    console.log("  Seed:    skipped (source is target)");
    return;
  }

  if (isWithin(from, to) || isWithin(to, from)) {
    throw new Error(
      "Seed homes must be separate and the target must be outside the installed home.",
    );
  }
  const reset = (process.env.PASEO_DEV_RESET_HOME ?? process.env.OTTO_DEV_RESET_HOME) === "1";
  const occupied = hasEntries(target);
  if (!reset && occupied) {
    console.log(`  Seed:    skipped (${target} already has data)`);
    return;
  }

  const configPath = join(source, "config.json");
  const config = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""))
    : { version: 1 };

  if (occupied) {
    // OTTO(dev-isolation): an explicit refresh preserves the previous dev data as a sibling.
    const backup = `${target}.previous-${randomUUID()}`;
    renameSync(target, backup);
    console.log(`  Seed:    previous checkout data retained at ${backup}`);
  }

  mkdirSync(target, { recursive: true });
  console.log(`  Seed:    copying metadata from ${source}`);
  copyJsonTree(join(source, "agents"), join(target, "agents"));
  copyJsonTree(join(source, "projects"), join(target, "projects"));

  // A snapshot does not own the source daemon's pending work. Recovery normalizes
  // copied running records on startup without sending a prompt when disabled.
  config.agents = { ...config.agents, resumeOnStartup: false };
  writeFileSync(join(target, "config.json"), JSON.stringify(config, null, 2), {
    flag: "wx",
    mode: 0o600,
  });

  console.log(`  Seed:    copied metadata from ${source}`);
}

// Durable JSON metadata only. Runtime files (pid files, sockets, logs) must not be copied.
function copyJsonTree(source, target) {
  if (!existsSync(source)) {
    return;
  }

  cpSync(source, target, {
    recursive: true,
    dereference: true,
    force: false,
    errorOnExist: true,
    filter: (path) => isDirectory(path) || path.endsWith(".json"),
  });
}

function hasEntries(path) {
  try {
    return readdirSync(path).length > 0;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  seedPaseoHome(process.argv[2], process.argv[3]);
}
