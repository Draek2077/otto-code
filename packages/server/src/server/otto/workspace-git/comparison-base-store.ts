import { dirname, join } from "node:path";
import { lstat, readFile } from "node:fs/promises";
import pLimit from "p-limit";
import { z } from "zod";
import { getPaseoWorktreeMetadataPath } from "../../../utils/worktree-metadata.js";
import { writePrivateFileAtomic } from "../../private-files.js";

// Keep Otto 0.9's branch-keyed record: a plain checkout shares its gitdir across branches.
const Document = z
  .object({
    version: z.literal(1),
    byBranch: z.record(
      z.string(),
      z.object({ ref: z.string().min(1), source: z.enum(["user", "inferred"]) }).passthrough(),
    ),
  })
  .passthrough();
async function file(root: string) {
  return join(dirname(await getPaseoWorktreeMetadataPath(root)), "diff-base.json");
}
async function read(target: string) {
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024)
      throw new Error("The saved comparison branches could not be read.");
    return Document.parse(JSON.parse(await readFile(target, "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return { version: 1 as const, byBranch: {} };
    throw error;
  }
}
export async function readComparisonBase(
  root: string,
  branch: string | null,
): Promise<string | null> {
  if (!branch) return null;
  return (await read(await file(root))).byBranch[branch]?.ref ?? null;
}
// Keep read/modify/write atomic across simultaneous branch edits in this daemon.
const serializeWrite = pLimit(1);
export async function writeComparisonBase(root: string, branch: string, ref: string) {
  const target = await file(root);
  return serializeWrite(saveBranch, target, branch, ref);
}
async function saveBranch(target: string, branch: string, ref: string) {
  const current = await read(target);
  await writePrivateFileAtomic(
    target,
    JSON.stringify(
      {
        ...current,
        byBranch: {
          ...current.byBranch,
          [branch]: { ...current.byBranch[branch], ref, source: "user" },
        },
      },
      null,
      2,
    ) + "\n",
  );
}
