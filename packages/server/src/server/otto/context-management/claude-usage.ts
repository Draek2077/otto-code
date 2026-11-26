import { z } from "zod";
import type { ContextUsageReport } from "@getpaseo/plugin/otto/context-usage";

const nativeUsage = z.object({
  totalTokens: z.number().finite().nonnegative(),
  maxTokens: z.number().finite().positive(),
  categories: z
    .array(
      z.object({
        name: z.string().max(200),
        tokens: z.number().finite().nonnegative(),
        kind: z.enum(["used", "free", "buffer", "deferred"]).optional(),
        isDeferred: z.boolean().optional(),
      }),
    )
    .max(128),
});

function categoryKind(category: z.infer<typeof nativeUsage>["categories"][number]) {
  if (category.kind) return category.kind;
  if (category.isDeferred) return "deferred" as const;
  if (/^free space$/i.test(category.name)) return "free" as const;
  if (/^(auto.?compact|compaction) buffer$/i.test(category.name)) return "buffer" as const;
  return "used" as const;
}

export function claudeContextUsage(value: unknown): ContextUsageReport {
  const usage = nativeUsage.parse(value);
  return {
    capturedAt: new Date().toISOString(),
    usedTokens: usage.totalTokens,
    maxTokens: usage.maxTokens,
    totalSource: "reported",
    breakdown: {
      source: "provider",
      categories: usage.categories.map((category) => ({
        name: category.name,
        tokens: category.tokens,
        // The installed SDK control response still uses names/isDeferred for these kinds.
        kind: categoryKind(category),
      })),
    },
  };
}
