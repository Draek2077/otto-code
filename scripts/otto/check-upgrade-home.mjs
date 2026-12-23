// Read the same records as the candidate daemon without starting a host, loading
// config, contacting providers or publishing workspaces.v2.json.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import pino from "pino";
import { parseStoredAgentRecord } from "../../packages/server/src/server/agent/agent-storage.ts";
import {
  FileBackedProjectRegistry,
  FileBackedWorkspaceRegistry,
} from "../../packages/server/src/server/workspace-registry.ts";
import { workspaceRegistryFiles } from "../../packages/server/src/server/workspace-registry-storage.ts";
import { OTTO_HOME_SNAPSHOT_DIRNAME } from "../../packages/server/src/server/otto/home-snapshot.ts";

function chatFiles(directory, includeProjects = true) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && includeProjects) return chatFiles(path, false);
    return entry.isFile() && entry.name.endsWith(".json") ? [path] : [];
  });
}

function inspectChats(home, workspaces, missingProjects) {
  const ids = new Set();
  const chats = {
    total: 0,
    archived: 0,
    invalid: 0,
    duplicates: 0,
    missingWorkspace: 0,
    missingProject: 0,
  };
  for (const path of chatFiles(join(home, "agents"))) {
    chats.total++;
    try {
      const chat = parseStoredAgentRecord(JSON.parse(readFileSync(path, "utf8")));
      if (ids.has(chat.id)) chats.duplicates++;
      ids.add(chat.id);
      if (chat.archivedAt) chats.archived++;
      if (!workspaces.has(chat.workspaceId)) chats.missingWorkspace++;
      if (missingProjects.has(chat.workspaceId)) chats.missingProject++;
    } catch {
      chats.invalid++;
    }
  }
  return chats;
}

function checkLegacyFile(home, legacy, issues) {
  const backup = join(home, OTTO_HOME_SNAPSHOT_DIRNAME);
  const original = workspaceRegistryFiles(backup).legacyFilePath;
  if (!existsSync(join(backup, ".complete")) || !existsSync(original)) {
    issues.push(
      "Both registries exist without a verified original. Review their contents separately.",
    );
  } else if (!readFileSync(original).equals(readFileSync(legacy))) {
    issues.push(
      "The legacy workspace file differs from the upgrade snapshot. The new daemon reads only v2. Preserve both files and reconcile changes before switching.",
    );
  }
}

async function inspect(home) {
  const issues = [];
  const logger = pino({ level: "silent" });
  const projectFile = join(home, "projects", "projects.json");
  const { filePath, legacyFilePath } = workspaceRegistryFiles(home);
  const hasCurrent = existsSync(filePath);
  const workspaceFile = hasCurrent ? filePath : legacyFilePath;
  const projectBytes = readFileSync(projectFile, "utf8");
  const workspaceBytes = readFileSync(workspaceFile, "utf8");
  // Supply an in-memory sink for the first import. Do not pass live paths to a writer.
  const writeRecords = async () => {};
  const projects = await new FileBackedProjectRegistry(projectFile, logger, {
    writeRecords,
  }).list();
  const workspaces = await new FileBackedWorkspaceRegistry(filePath, logger, {
    legacyFilePath,
    writeRecords,
  }).listAll();
  const rawProjects = JSON.parse(projectBytes.replace(/^\uFEFF/, ""));
  if (!Array.isArray(rawProjects) || projects.length !== rawProjects.length) {
    issues.push("Some project records are invalid or duplicated.");
  }
  if (hasCurrent && existsSync(legacyFilePath)) checkLegacyFile(home, legacyFilePath, issues);
  const projectIds = new Set(projects.map((p) => p.projectId));
  const unlinked = workspaces.filter((w) => w.projectId !== null && !projectIds.has(w.projectId));
  const chats = inspectChats(
    home,
    new Set(workspaces.map((w) => w.workspaceId)),
    new Set(unlinked.map((w) => w.workspaceId)),
  );
  if (unlinked.some((w) => !w.archivedAt))
    issues.push("An active workspace refers to a missing project.");
  if (chats.invalid || chats.duplicates || chats.missingWorkspace || chats.missingProject)
    issues.push("Review unreadable, duplicate or unlinked chat records before upgrading.");
  if (
    projectBytes !== readFileSync(projectFile, "utf8") ||
    workspaceBytes !== readFileSync(workspaceFile, "utf8") ||
    hasCurrent !== existsSync(filePath)
  )
    issues.push("The registry changed during inspection. Repeat with Otto stopped.");
  if (existsSync(join(home, "otto.pid")))
    issues.push("A daemon PID file is present. Verify Otto has exited before switching versions.");
  return {
    registry: hasCurrent ? "v2" : "legacy",
    projects: projects.length,
    workspaces: workspaces.length,
    archivedWithoutProject: unlinked.filter((w) => w.archivedAt).length,
    chats,
    issues,
  };
}

try {
  if (process.argv.length !== 3 || !process.argv[2].trim()) throw new Error();
  const result = await inspect(resolve(process.argv[2]));
  console.log(JSON.stringify(result, null, 2));
  console.error(
    "Read-only metadata check. Transcript recovery, drafts and rollback still need separate verification.",
  );
  if (result.issues.length) process.exitCode = 1;
} catch {
  console.error(
    "Could not validate this home. Supply the existing Otto home directory with readable projects, workspaces and agents. No files were changed.",
  );
  process.exitCode = 2;
}
