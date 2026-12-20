import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { assertDevHomeDestination } from "../seed-dev-home.mjs";

const [file, listen] = process.argv.slice(2);
if (!file || !listen) throw new Error("Expected a dev config path and listen address");
assertDevHomeDestination(path.dirname(file));
let config = {};
try {
  config = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw new Error("Invalid dev configuration");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
config.version ??= 1;
config.daemon ??= {};
config.daemon.listen = listen;
config.daemon.cors ??= {};
config.daemon.cors.allowedOrigins = ["*"];
mkdirSync(path.dirname(file), { recursive: true });
const temporary = `${file}.${randomUUID()}.tmp`;
writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
try {
  renameSync(temporary, file);
} catch (error) {
  unlinkSync(temporary);
  throw error;
}
