import { quoteTerminalPath } from "../../otto/terminal/drop"; // OTTO(terminal-paths): preserve literal POSIX filenames.

function escapeWindowsPath(path: string): string {
  if (!path.includes(" ")) {
    return path;
  }
  return `"${path}"`;
}

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** Quotes a path for the shell of the machine it belongs to, identified by the path's shape. */
export function prepareTerminalPath(path: string): string {
  if (WINDOWS_PATH.test(path)) {
    return escapeWindowsPath(path);
  }
  return quoteTerminalPath(path);
}

export function prepareDroppedPathsForTerminal(paths: readonly string[]): string {
  return paths.map(prepareTerminalPath).join(" ");
}
