import type { z } from "zod";
import type { PreviewCommandSchema, PreviewServer } from "@getpaseo/plugin/otto/preview";

export type PreviewCommand = z.infer<typeof PreviewCommandSchema>;
export type PreviewEntry = {
  id: string;
  name: string;
  port: number;
} & (
  | { command: PreviewCommand; server: PreviewServer | null }
  | { command: null; server: PreviewServer }
);

// The host joins JSON-encoded argv tokens. Only drop quotes for an entire
// sequence of simple tokens; keep escaped, spaced or shell-sensitive text exact.
export function launchLabel(command: string) {
  return /^"[a-zA-Z0-9_./-]+"(?: "[a-zA-Z0-9_./-]+")*$/.test(command)
    ? command.replaceAll('"', "")
    : command;
}

export function commandToStart({ server, command }: PreviewEntry) {
  if (!server || server.status === "stopped") return command;
  // The host can retain a failed spawn with no process. A timed-out
  // process still has an owner and must be explicitly stopped first.
  if (server.status === "error" && server.pid === null) return command;
  return null;
}

// The host keeps logs for stopped runs. Attach a launch to its live process
// first, then to the most recent matching run, leaving older output accessible.
export function previewEntries(
  commands: readonly PreviewCommand[],
  servers: readonly PreviewServer[],
): PreviewEntry[] {
  const remaining = new Set(servers);
  const entries: PreviewEntry[] = commands.map((command) => {
    const { name, port } = command;
    const matches = servers.filter((server) => server.name === name && server.port === port);
    const server =
      matches.find((item) => item.status === "ready" || item.status === "starting") ??
      matches.at(-1) ??
      null;
    if (server) remaining.delete(server);
    return { id: server?.id ?? "launch:" + name, name, port, command, server };
  });
  for (const server of remaining) {
    entries.push({ id: server.id, name: server.name, port: server.port, command: null, server });
  }
  return entries;
}
