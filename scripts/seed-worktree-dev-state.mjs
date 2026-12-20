#!/usr/bin/env node
// OTTO(dev-isolation): share the managed checkout path and inert upstream metadata seeding.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

// Worktree setup runs through a stable script shell: bash on macOS/Linux, but PowerShell
// on Windows. POSIX-only command strings (`VAR=1 cmd` env prefixes, `$VAR` expansion, `cp`,
// `./scripts/*.sh`) cannot express this step portably, so the seeding lives in Node — the
// one interpreter every Paseo checkout already depends on.

import { seedPaseoHome } from "./seed-dev-home.mjs";

const sourceRoot = process.env.PASEO_SOURCE_CHECKOUT_PATH || process.env.OTTO_SOURCE_CHECKOUT_PATH;
const targetRoot =
  process.env.PASEO_WORKTREE_PATH || process.env.OTTO_WORKTREE_PATH || process.cwd();

if (!sourceRoot || sourceRoot === targetRoot) {
  process.exit(0);
}

seedPaseoHome(
  process.env.PASEO_DEV_SEED_HOME ||
    process.env.OTTO_DEV_SEED_HOME ||
    join(sourceRoot, "packages/desktop/.dev/otto-home"),
  join(targetRoot, "packages/desktop/.dev/otto-home"),
);
copyServerEnv();

function copyServerEnv() {
  const source = join(sourceRoot, "packages/server/.env");
  const target = join(targetRoot, "packages/server/.env");

  // Untracked local config. A checkout without one is normal, so this is not a setup failure.
  if (!existsSync(source)) {
    console.log(`  Env:     skipped (${source} missing)`);
    return;
  }

  if (existsSync(target)) return; // OTTO(dev-isolation): preserve any local environment edits.
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { force: false, errorOnExist: true });
  console.log(`  Env:     copied ${source}`);
}
