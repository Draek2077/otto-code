import type { createE2ETestContext } from "../helpers/test-daemon.ts";

export interface ProviderModel {
  model: string;
  id: string;
  description?: string;
}

type Run = Awaited<ReturnType<typeof createE2ETestContext>>["paseo"];

// The model-discovery RPC alone allows 90 seconds. Leave room for CLI
// startup, connection and teardown before the outer process deadline.
const commandTimeout = 120_000;

export async function readProviderModels(run: Run, provider: string): Promise<ProviderModel[]> {
  const args = ["provider", "models", provider, "--json"];
  const timeoutMessage = `CLI command timed out after ${commandTimeout}ms: paseo ${args.join(" ")}`;
  for (let attempt = 1; ; attempt++) {
    const result = await run(args, { timeout: commandTimeout }).catch((error: unknown) => {
      // The subprocess watchdog rejects instead of returning an exit code.
      // Never retry unrelated spawn failures or a different command.
      if (!(error instanceof Error) || error.message !== timeoutMessage) throw error;
      return { exitCode: 1, stdout: "", stderr: error.message };
    });
    if (result.exitCode === 0) return JSON.parse(result.stdout.trim()) as ProviderModel[];

    const detail = `${result.stdout}\n${result.stderr}`;
    if (attempt === 3 || !/transport closed|timed out|timeout|socket|econn/i.test(detail)) {
      throw new Error(`provider models ${provider} should exit 0\n${detail}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
  }
}
