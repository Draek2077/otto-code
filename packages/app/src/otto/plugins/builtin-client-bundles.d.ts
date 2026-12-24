// Type checking can run before Metro or Vitest has prepared the local bundles.
declare module "*otto-builtin-clients.json" {
  const clients: Readonly<Record<string, string>>;
  export default clients;
}
