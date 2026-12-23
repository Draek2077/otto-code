import { expect, it } from "vitest";
import { contextUsageView } from "./context-usage-model";

const live = { contextWindowUsedTokens: 32000, contextWindowMaxTokens: 128000 };
const current = { usedTokens: 32000, maxTokens: 128000, percentage: 25 };

it("updates an open pre-turn popup when the meter receives its first window", () => {
  const empty = { capturedAt: "before" };
  expect(contextUsageView(empty, null).percentage).toBeNull();
  expect(contextUsageView(empty, null, live)).toMatchObject({
    used: 32000,
    max: 128000,
    percentage: 25,
    estimated: false,
  });
  expect(contextUsageView(empty, current).percentage).toBe(25);
});

it("never combines an estimated host count with the meter's model limit", () => {
  const report = { capturedAt: "now", usedTokens: 350, totalSource: "estimated" as const };
  expect(contextUsageView(report, current, live)).toMatchObject({
    used: 350,
    max: undefined,
    percentage: null,
    estimated: true,
  });
});

it("does not infer context from billing counters or an incomplete live pair", () => {
  expect(
    contextUsageView(undefined, null, {
      inputTokens: 300,
      outputTokens: 50,
      contextWindowMaxTokens: 1000,
    }).percentage,
  ).toBeNull();
  expect(
    contextUsageView(undefined, null, { ...live, contextWindowMaxTokens: 0 }).percentage,
  ).toBeNull();
});
