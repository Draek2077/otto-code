import clients from "../../../.expo/otto-builtin-clients.json";

/** Only bundled code is exempt from approval, never a host-supplied implementation. */
export function isOttoBuiltin(id: string): boolean {
  return Object.hasOwn(clients, id);
}

export function withBundledOttoClient<T extends { id: string; clientBundle?: string | null }>(
  entry: T,
): T {
  if (!isOttoBuiltin(entry.id)) return entry;
  return { ...entry, clientBundle: clients[entry.id as keyof typeof clients] };
}

export function optionalExtensions<T extends { id: string }>(items: T[]): T[] {
  return items.filter((item) => !isOttoBuiltin(item.id));
}
