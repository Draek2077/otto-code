// Paseo's stores parse with their own schemas and rewrite files without fields
// they do not know. An Otto 0.9 home carries Otto-only fields in those same files
// (per-project Kanban, Knowledge, artifact and workflow locations; agent
// personality and team data), so the first rewrite would drop them.
//
// Before Otto 0.10 first touches a home created by an earlier release, every store
// Paseo reads or rewrites is copied, unchanged, into otto-0.9-backup/. Otto
// features read their 0.9 data back from there. The snapshot is taken once.

import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { ensurePrivateDirectory, writePrivateFileAtomicSync } from "../private-files.js";

export const OTTO_HOME_SNAPSHOT_DIRNAME = "otto-0.9-backup";
const SNAPSHOT_COMPLETE_FILENAME = ".complete";
const INITIALIZED_MARKER_FILENAME = ".otto-0.10-initialized";

// Files and directories Paseo's stores own, plus the daemon identity files.
const PASEO_STORE_ENTRIES = [
  "config.json",
  "projects",
  "agents",
  "schedules",
  "agent-requests",
  "push-tokens.json",
  "server-id",
  "daemon-keypair.json",
  "forge-connections.json",
  "integration-authorizations.json",
];

// Windows may briefly deny a directory rename while an indexer examines a just-copied
// file. This synchronous startup boundary cannot let any store open before publication.
export function publishHomeSnapshot(
  staging: string,
  snapshotDir: string,
  platform: NodeJS.Platform = process.platform,
  rename: typeof renameSync = renameSync,
): void {
  const complete = path.join(snapshotDir, SNAPSHOT_COMPLETE_FILENAME);
  const delays = [10, 25, 50, 100, 200];
  for (let attempt = 0; ; attempt++) {
    try {
      rename(staging, snapshotDir);
      return;
    } catch (error) {
      if (existsSync(complete)) return;
      const code = (error as NodeJS.ErrnoException).code;
      const delay = delays[attempt];
      if (
        platform !== "win32" ||
        delay === undefined ||
        existsSync(snapshotDir) ||
        (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")
      )
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
    }
  }
}

// COMPAT(otto09HomeSnapshot): added in v0.10.0, remove after 2027-04-21 once 0.9 homes have migrated.
export function ensureOttoHomeSnapshot(home: string): void {
  const marker = path.join(home, INITIALIZED_MARKER_FILENAME);
  if (existsSync(marker)) return;

  const snapshotDir = path.join(home, OTTO_HOME_SNAPSHOT_DIRNAME);
  const complete = path.join(snapshotDir, SNAPSHOT_COMPLETE_FILENAME);
  // A restored or partially copied home may have records but no config.
  const entries = PASEO_STORE_ENTRIES.filter((entry) => existsSync(path.join(home, entry)));
  if (entries.length && !existsSync(complete)) {
    if (existsSync(snapshotDir) && !existsSync(complete)) {
      throw new Error(
        "Incomplete Otto 0.9 backup. Preserve and move the unfinished backup before restarting Otto.",
      );
    }
    // Never mix a partial copy from a previous startup with the current stores.
    // A simultaneous reader may finish first. Only its complete snapshot wins.
    const staging = mkdtempSync(snapshotDir + ".pending-");
    try {
      ensurePrivateDirectory(staging);
      for (const entry of entries) {
        cpSync(path.join(home, entry), path.join(staging, entry), {
          recursive: true,
          force: false,
          errorOnExist: true,
        });
      }
      writePrivateFileAtomicSync(
        path.join(staging, SNAPSHOT_COMPLETE_FILENAME),
        `${JSON.stringify({ takenAt: new Date().toISOString(), entries }, null, 2)}\n`,
      );
      publishHomeSnapshot(staging, snapshotDir);
    } finally {
      if (existsSync(staging)) rmSync(staging, { recursive: true, maxRetries: 3, retryDelay: 25 });
    }
  }
  ensurePrivateDirectory(home);
  writePrivateFileAtomicSync(marker, `${new Date().toISOString()}\n`);
}
