// Paseo's runtime schemas intentionally strip fields they do not own. Preserve
// those fields only at the disk boundary so editing a project or chat cannot
// discard Otto 0.9 settings before their owning features return. Known fields
// remain entirely Paseo-owned, including explicit removal and record deletion.
import { readFile } from "node:fs/promises";
import { writeFileAtomic, writeJsonFileAtomic } from "../atomic-file.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// COMPAT(otto09WorkspaceFields): added in v0.10.0, remove after 2027-04-21 once persisted homes have migrated.
export function normalizeOttoWorkspaceRecord(value: unknown): unknown {
  if (!isObject(value) || typeof value.workspaceId !== "string") return value;
  return {
    ...value,
    ...(value.isPaseoOwnedWorktree === undefined && typeof value.isOttoOwnedWorktree === "boolean"
      ? { isPaseoOwnedWorktree: value.isOttoOwnedWorktree }
      : {}),
    ...(value.background === undefined && typeof value.hidden === "boolean"
      ? { background: value.hidden }
      : {}),
  };
}

/** Pure disk-boundary merge. Unknown fields are retained here, never added to execution DTOs. */
export function preserveUnknownFields(original: unknown, parsed: unknown, next: unknown): unknown {
  if (Array.isArray(original) && Array.isArray(parsed) && Array.isArray(next)) {
    return next.map((item: unknown) => {
      if (!isObject(item) || typeof item.id !== "string") return item;
      const index = parsed.findIndex((old: unknown) => isObject(old) && old.id === item.id);
      return index < 0 ? item : preserveUnknownFields(original[index], parsed[index], item);
    });
  }
  if (!isObject(original) || !isObject(parsed) || !isObject(next)) return next;
  const result = { ...next };
  for (const [key, value] of Object.entries(original)) {
    if (!Object.hasOwn(parsed, key) && !Object.hasOwn(next, key)) {
      Object.defineProperty(result, key, { value, enumerable: true, configurable: true });
    } else if (Object.hasOwn(next, key)) {
      Object.defineProperty(result, key, {
        value: preserveUnknownFields(value, parsed[key], next[key]),
        enumerable: true,
        configurable: true,
      });
    }
  }
  return result;
}

async function readPrevious(file: string): Promise<unknown> {
  try {
    return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function writeOttoAgentRecord<T>(
  file: string,
  record: T,
  previousFile: string | undefined,
  parse: (value: unknown) => T,
  prepareDiskRecord?: (saved: unknown) => void,
): Promise<void> {
  const original = await readPrevious(previousFile ?? file);
  const saved =
    original === undefined ? record : preserveUnknownFields(original, parse(original), record);
  if (original !== undefined) {
    // Paseo now reads featureValues into providerOptions and features into controls.
    // Reintroducing the retired keys resurrects a setting after its explicit removal.
    // Preserve historical descriptors (including Otto-only unavailableReason) as
    // inert data, outside the active provider configuration.
    if (isObject(saved)) {
      if (Array.isArray(saved.features)) {
        if (!Object.hasOwn(saved, "ottoLegacyFeatures")) saved.ottoLegacyFeatures = saved.features;
        delete saved.features;
      }
      if (isObject(saved.config)) delete saved.config.featureValues;
    }
    prepareDiskRecord?.(saved);
  }
  await writeJsonFileAtomic(file, saved);
}

// The registry queue owns immutable parsed records. Reuse untouched disk rows
// only while the file still matches the snapshot. Project metadata can change
// through a separate writer on that queue, so always compare before publishing.
export class RegistryDisk<T> {
  private bytes?: string;
  private readonly rows = new Map<string, { raw: unknown; parsed: T }>();
  constructor(
    private readonly getId: (record: T) => string,
    private readonly parse: (raw: unknown) => T,
  ) {}

  remember(bytes: string | undefined, raw: unknown[], records: Iterable<T>) {
    this.bytes = bytes;
    this.rows.clear();
    let index = 0;
    for (const parsed of records) this.rows.set(this.getId(parsed), { raw: raw[index++], parsed });
  }

  async write(file: string, records: readonly T[]) {
    let bytes: string | undefined;
    try {
      bytes = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (bytes !== this.bytes) {
      // Preserve fresh Otto metadata, but never replace an externally changed
      // set of identities or silently revert changes to Paseo's fields.
      if (bytes === undefined) throw new Error("Registry removed on disk. Restart before editing.");
      const raw: unknown = JSON.parse(bytes.replace(/^\uFEFF/, ""));
      if (!Array.isArray(raw) || raw.length !== this.rows.size)
        throw new Error("Registry changed on disk. Restart before editing.");
      const seen = new Set<string>();
      const parsed = raw.map((value) => {
        const record = this.parse(normalizeOttoWorkspaceRecord(value));
        const id = this.getId(record);
        if (seen.has(id) || JSON.stringify(this.rows.get(id)?.parsed) !== JSON.stringify(record))
          throw new Error("Registry changed on disk. Restart before editing.");
        seen.add(id);
        return record;
      });
      this.remember(bytes, raw, parsed);
    }
    const saved = records.map((record) => {
      const old = this.rows.get(this.getId(record));
      if (!old) return record;
      return old.parsed === record ? old.raw : preserveUnknownFields(old.raw, old.parsed, record);
    });
    const next = JSON.stringify(saved, null, 2);
    await writeFileAtomic(file, next);
    this.remember(next, saved, records);
  }
}
