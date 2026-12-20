import type { AsyncStorageStatic } from "@react-native-async-storage/async-storage";

// COMPAT(otto09AppState): added in v0.10.0; review after 2027-04-21, retain
// recovery copies until the corresponding Otto features have been rebuilt.
export const OTTO_APP_RECOVERY_PREFIX = "@otto:pre-0.10/";
const PROTECTED_KEYS = new Set([
  "@otto:settings",
  "@otto:app-settings",
  "@otto:create-agent-preferences",
  "otto-drafts",
  "@otto:review-draft-store",
  "workspace-browser-store",
  "workspace-layout-state",
  "panel-state",
  "sidebar-view",
  "sidebar-project-workspace-order",
  "sidebar-collapsed-sections",
]);
export function isProtectedOttoStorageKey(key: string): boolean {
  return PROTECTED_KEYS.has(
    key.replace(/^@paseo(?=[:/])/, "@otto").replace(/^paseo(?=[:-])/, "otto"),
  );
}

export async function readOttoSettingsRecovery(storage: {
  getItem(key: string): Promise<string | null>;
}): Promise<Record<string, unknown> | null> {
  for (const key of ["@otto:app-settings", "@otto:settings"]) {
    const raw = await storage.getItem(`${OTTO_APP_RECOVERY_PREFIX}${encodeURIComponent(key)}`);
    if (raw === null) continue;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      /* An invalid original is retained for recovery, not used as preferences. */
    }
  }
  return null;
}
class RecoveryWriteError extends Error {
  constructor(cause: unknown) {
    super(
      "Could not preserve Otto app state" + (cause instanceof Error ? ": " + cause.message : ""),
      { cause },
    );
  }
}

// Only an already-decoded settings object can be used in read-only mode.
// Explicit writes must continue to reject until the device can save again.
export function isOttoStorageWriteBlocked(error: unknown): boolean {
  if (error instanceof RecoveryWriteError) return true;
  if (!error || typeof error !== "object") return false;
  if ("name" in error && error.name === "QuotaExceededError") return true;
  if ("code" in error && (error.code === "ENOSPC" || error.code === "SQLITE_FULL")) return true;
  return (
    error instanceof Error && /\b(QuotaExceededError|SQLITE_FULL|ENOSPC)\b/i.test(error.message)
  );
}

/** Keep original settings before Paseo validators or migrations can rewrite them.
 * Recovery keys never participate in app hydration. Explicit clear still clears all
 * storage. Credentials and host-registry keys are deliberately outside this set. */
export function createOttoStorageContinuity(backing: AsyncStorageStatic): AsyncStorageStatic {
  const pending = new Map<string, Promise<void>>();
  const remembered = new Set<string>();
  async function remember(key: string, raw: string | null): Promise<void> {
    if (raw === null || !PROTECTED_KEYS.has(key) || remembered.has(key)) return;
    const existing = pending.get(key);
    if (existing) return existing;
    const operation = (async () => {
      const backupKey = `${OTTO_APP_RECOVERY_PREFIX}${encodeURIComponent(key)}`;
      if ((await backing.getItem(backupKey)) === null) await backing.setItem(backupKey, raw);
      remembered.add(key);
    })().catch((error: unknown) => {
      throw new RecoveryWriteError(error);
    });
    pending.set(key, operation);
    try {
      await operation;
    } finally {
      if (pending.get(key) === operation) pending.delete(key);
    }
  }
  async function rememberOnRead(key: string, value: string | null) {
    // A readable draft must not disappear because its recovery copy does not fit.
    // A failed copy is never marked complete. All mutations retry and fail closed.
    await remember(key, value).catch((error: unknown) => {
      if (!(error instanceof RecoveryWriteError)) throw error;
    });
  }
  async function beforeChange(key: string) {
    if (!PROTECTED_KEYS.has(key) || remembered.has(key)) return;
    await remember(key, await backing.getItem(key));
  }
  async function beforeBatch(keys: readonly string[]) {
    // Finish every required recovery copy before changing any live entry.
    await Promise.all([...new Set(keys)].map(beforeChange));
  }
  function failure(error: unknown): Error {
    return error instanceof Error ? error : new Error("Could not preserve Otto app state");
  }
  return {
    ...backing,
    async clear(callback) {
      await backing.clear(callback);
      remembered.clear();
    },
    async getItem(key, callback) {
      try {
        const value = await backing.getItem(key);
        await rememberOnRead(key, value);
        callback?.(null, value);
        return value;
      } catch (error) {
        callback?.(failure(error), null);
        throw error;
      }
    },
    async setItem(key, value, callback) {
      try {
        await beforeChange(key);
        await backing.setItem(key, value);
        callback?.(null);
      } catch (error) {
        callback?.(failure(error));
        throw error;
      }
    },
    async removeItem(key, callback) {
      try {
        await beforeChange(key);
        await backing.removeItem(key);
        callback?.(null);
      } catch (error) {
        callback?.(failure(error));
        throw error;
      }
    },
    async multiGet(keys, callback) {
      try {
        const pairs = await backing.multiGet(keys);
        await Promise.all(pairs.map(([key, value]) => rememberOnRead(key, value)));
        callback?.(null, pairs);
        return pairs;
      } catch (error) {
        callback?.([failure(error)], []);
        throw error;
      }
    },
    async multiSet(pairs, callback) {
      try {
        await beforeBatch(pairs.map(([key]) => key));
        await backing.multiSet(pairs);
        callback?.(null);
      } catch (error) {
        callback?.([failure(error)]);
        throw error;
      }
    },
    async multiRemove(keys, callback) {
      try {
        await beforeBatch(keys);
        await backing.multiRemove(keys);
        callback?.(null);
      } catch (error) {
        callback?.([failure(error)]);
        throw error;
      }
    },
    async mergeItem(key, value, callback) {
      await beforeChange(key);
      return backing.mergeItem(key, value, callback);
    },
    async multiMerge(pairs, callback) {
      await beforeBatch(pairs.map(([key]) => key));
      return backing.multiMerge(pairs, callback);
    },
    async getAllKeys(callback) {
      try {
        const keys = (await backing.getAllKeys()).filter(
          (key) => !key.startsWith(OTTO_APP_RECOVERY_PREFIX),
        );
        callback?.(null, keys);
        return keys;
      } catch (error) {
        callback?.(failure(error), []);
        throw error;
      }
    },
  };
}
