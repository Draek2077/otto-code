/** Keep the Paseo handshake seam declarative and advertise only a composed owner. */
export function ottoArtifactCapabilities(
  runtime: { supportsBuiltinRpc?(id: string): boolean } | undefined,
) {
  const available = runtime?.supportsBuiltinRpc?.("otto-artifacts") === true;
  return {
    ottoArtifacts: available,
    ottoArtifactCreationEffort: available,
    ottoArtifactStatusFilter: available,
  };
}
