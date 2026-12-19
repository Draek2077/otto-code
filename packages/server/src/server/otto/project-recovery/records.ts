// The store keeps its normal write queue locked while the coordinator writes
// the journal and stages files. New paths become visible together after commit.
export interface RecoveryRecords<T> {
  records: readonly T[];
  write(updates: readonly T[]): Promise<void>;
  commit(updates: readonly T[]): void;
  freeze(): void;
}

type Placement = { rootPath: string } | { cwd: string };
function location(record: Placement) {
  return "rootPath" in record ? record.rootPath : record.cwd;
}

// Metadata refreshes and snapshots can have captured a whole record before
// waiting behind a relocation. Never let such an upsert put the old path back.
export class RelocatedPaths {
  private readonly previous = new Map<string, Set<string>>();
  remember(id: string, before: Placement | undefined, next: Placement) {
    if (!before || location(before) === location(next)) return;
    const paths = this.previous.get(id) ?? new Set<string>();
    paths.add(location(before));
    this.previous.set(id, paths);
  }
  check(id: string, current: Placement | undefined, next: Placement) {
    if (
      current &&
      this.previous.get(id)?.has(location(next)) &&
      location(current) !== location(next)
    )
      throw new Error("The project moved while this request was pending. Reopen the project.");
  }
}
