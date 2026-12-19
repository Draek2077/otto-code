import { afterEach, expect, it, vi } from "vitest";
import { readProviderModels } from "../../tests/otto/provider-models.js";

const success = { exitCode: 0, stdout: '[{"id":"vendor/model","model":"Test"}]', stderr: "" };
const deadline = new Error(
  "CLI command timed out after 120000ms: paseo provider models opencode --json",
);

afterEach(() => {
  vi.useRealTimers();
});

it("allows a cold start longer than the old 60 second watchdog", async () => {
  vi.useFakeTimers();
  const run = vi.fn(async (_args: string[], options?: { timeout?: number }) => {
    await new Promise((resolve) => setTimeout(resolve, 75_000));
    if ((options?.timeout ?? 60_000) <= 90_000)
      throw new Error("Process deadline preempts discovery");
    return success;
  });
  const response = readProviderModels(run, "opencode");
  await vi.advanceTimersByTimeAsync(75_000);
  await expect(response).resolves.toEqual([{ id: "vendor/model", model: "Test" }]);
  expect(run).toHaveBeenCalledExactlyOnceWith(["provider", "models", "opencode", "--json"], {
    timeout: 120_000,
  });
});

it("retries a rejected command deadline and a transient exit under one attempt limit", async () => {
  vi.useFakeTimers();
  const run = vi
    .fn()
    .mockRejectedValueOnce(deadline)
    .mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "Transport closed" })
    .mockResolvedValueOnce(success);
  const response = readProviderModels(run, "opencode");
  await vi.runAllTimersAsync();
  await expect(response).resolves.toHaveLength(1);
  expect(run).toHaveBeenCalledTimes(3);
});

it("fails a persistent timeout after the third attempt", async () => {
  vi.useFakeTimers();
  const run = vi.fn().mockRejectedValue(deadline);
  const failure = expect(readProviderModels(run, "opencode")).rejects.toThrow(deadline.message);
  await vi.runAllTimersAsync();
  await failure;
  expect(run).toHaveBeenCalledTimes(3);
});

it("preserves permanent errors and malformed output without retrying", async () => {
  const run = vi
    .fn()
    .mockRejectedValueOnce(new Error("spawn failed"))
    .mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "Unknown provider" })
    .mockResolvedValueOnce({ ...success, stdout: "not JSON" });
  await expect(readProviderModels(run, "opencode")).rejects.toThrow("spawn failed");
  await expect(readProviderModels(run, "opencode")).rejects.toThrow("Unknown provider");
  await expect(readProviderModels(run, "opencode")).rejects.toThrow(SyntaxError);
  expect(run).toHaveBeenCalledTimes(3);
});
