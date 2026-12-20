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

// A cold CI runner transforms the whole web bundle (≈ 6,200 modules) on this request: 70–120 s
// on GitHub's runners. The limit only catches a Metro that stopped making progress.
export const COLD_BUNDLE_TIMEOUT_MS = metroBundleTimeout(
  process.env.OTTO_E2E_METRO_BUNDLE_TIMEOUT_MS ?? "300000",
); // OTTO(e2e)

// Inline requires put the file pane, the terminal pane and other heavy screens in lazy chunks that
// Metro transforms on first request (6-22 s on a CI runner). The entry bundle lists every chunk URL,
// so warming them here keeps that cost out of the first test that opens each screen.
const LAZY_CHUNK_URL = /"(\/[^"]*\.bundle\?[^"]*modulesOnly=true&runModule=false)"/g;

/** @param {URL} url @param {boolean} [readSource] */
async function fetchWarm(url, readSource = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(COLD_BUNDLE_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`Metro bundle warmup failed for ${url.pathname}: HTTP ${response.status}`);
  }
  // OTTO(e2e): only the entry bundle needs decoding to discover lazy chunks.
  if (readSource) return response.text();
  await response.body?.pipeTo(new WritableStream());
  return "";
}

/**
 * @param {number} port
 * @param {{ includeLazyChunks?: boolean }} [options]
 */
export async function warmMetro(port, options = {}) {
  const { includeLazyChunks = true } = options;
  const origin = `http://127.0.0.1:${port}`;
  const documentResponse = await fetch(origin, {
    signal: AbortSignal.timeout(COLD_BUNDLE_TIMEOUT_MS),
  });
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
    const bundle = await fetchWarm(scriptUrl, includeLazyChunks);
    if (!includeLazyChunks) continue;
    const chunkPaths = new Set([...bundle.matchAll(LAZY_CHUNK_URL)].map((match) => match[1]));
    for (const chunkPath of chunkPaths) {
      await fetchWarm(new URL(chunkPath, origin));
    }
  }
}
