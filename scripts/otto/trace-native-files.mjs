import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

/** Nix's glibc Node cannot load extract-zip's colocated musl variant. Keep its real binding strict. */
export function includeTracedNativeFile(file, { platform, glibcVersion }) {
  if (platform !== "linux" || !glibcVersion) return true;
  return !/^node_modules\/@electron-internal\/extract-zip\/index\.linux-[a-z0-9_-]+-musl\.node$/.test(
    file.replaceAll("\\", "/"),
  );
}

// Node's Windows resolver can follow an npm workspace junction to a bin
// subpath without nft recording the junction itself. Keep the resolved link
// only if it is inside this checkout and owns the actual traced target.
export async function windowsWorkspaceJunction(root, importerRequire, specifier, target) {
  if (process.platform !== "win32" || specifier.startsWith(".") || path.isAbsolute(specifier))
    return;
  const packageName = specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
  for (const directory of importerRequire.resolve.paths(specifier) ?? []) {
    const link = path.join(directory, packageName);
    if (!link.startsWith(root + path.sep)) continue;
    const metadata = await lstat(link).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!metadata?.isSymbolicLink()) continue;
    const actual = await realpath(link);
    if (actual.startsWith(root + path.sep) && target.startsWith(actual + path.sep)) {
      return path.relative(root, link);
    }
  }
}
