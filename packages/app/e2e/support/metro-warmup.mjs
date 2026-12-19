// OTTO(e2e): a cold web bundle can outlast the normal two-minute limit.
// Keep server startup and test action deadlines independent of compilation.
/**
 * @param {string | undefined} value
 * @param {string} [platform]
 */
export function metroBundleTimeout(value, platform = process.platform) {
  if (!value?.trim()) return platform === "win32" ? 300_000 : 120_000;
  const ms = Number(value);
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 600_000) {
    throw new Error("OTTO_E2E_METRO_BUNDLE_TIMEOUT_MS must be between 1 and 600000 ms");
  }
  return ms;
}

/** @param {number} port */
export async function warmMetro(port) {
  const origin = `http://127.0.0.1:${port}`;
  const bundleTimeout = metroBundleTimeout(process.env.OTTO_E2E_METRO_BUNDLE_TIMEOUT_MS); // OTTO(e2e)
  const documentResponse = await fetch(origin, { signal: AbortSignal.timeout(120_000) });
  if (!documentResponse.ok) {
    throw new Error(`Metro document warmup failed with HTTP ${documentResponse.status}`);
  }
  const document = await documentResponse.text();
  const scriptSources = [...document.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map(
    (match) => match[1],
  );
  if (scriptSources.length === 0) {
    throw new Error("Metro document warmup found no scripts to compile");
  }
  for (const source of scriptSources) {
    const scriptUrl = new URL(source, origin);
    if (scriptUrl.origin !== origin) continue;
    // OTTO(e2e): drain the compiled bundle without copying it into a second large buffer.
    const signal = AbortSignal.timeout(bundleTimeout);
    try {
      const response = await fetch(scriptUrl, { signal });
      if (!response.ok) {
        throw new Error(
          `Metro bundle warmup failed for ${scriptUrl.pathname}: HTTP ${response.status}`,
        );
      }
      await response.body?.pipeTo(new WritableStream());
    } catch (cause) {
      if (!signal.aborted) throw cause;
      throw new Error(
        `Metro bundle warmup timed out after ${bundleTimeout}ms for ${scriptUrl.pathname}. Check compilation output or set OTTO_E2E_METRO_BUNDLE_TIMEOUT_MS for a cold build.`,
        { cause },
      );
    }
  }
}
