import { z } from "zod";
import { defineRpc } from "../rpc.js";
import { contextResult } from "./context-management.js";

const tokens = z.number().finite().nonnegative();
export const ContextTokenStatisticsSchema = z.object({
  inputTokens: tokens.optional(),
  cachedInputTokens: tokens.optional(),
  cacheCreationInputTokens: tokens.optional(),
  outputTokens: tokens.optional(),
  reasoningOutputTokens: tokens.optional(),
});
export const ContextUsageReportSchema = z.object({
  capturedAt: z.string(),
  usedTokens: tokens.optional(),
  maxTokens: tokens.positive().optional(),
  totalSource: z.enum(["reported", "estimated"]).optional(),
  statistics: ContextTokenStatisticsSchema.optional(),
  breakdown: z
    .object({
      source: z.enum(["provider", "estimated"]),
      categories: z
        .array(
          z.object({
            name: z.string().max(200),
            tokens,
            kind: z.enum(["used", "free", "buffer", "deferred"]),
          }),
        )
        .max(128),
    })
    .optional(),
});
export type ContextUsageReport = z.infer<typeof ContextUsageReportSchema>;
export type ContextTokenStatistics = z.infer<typeof ContextTokenStatisticsSchema>;

/** Counts only. Inspecting usage never returns prompt text or starts a provider session. */
export const readChatContextUsage = defineRpc({
  name: "context.usage.read.request",
  input: z.object({ hostId: z.string().min(1), agentId: z.string().min(1) }).strict(),
  output: contextResult(ContextUsageReportSchema),
});
export const inspectProviderContextUsage = defineRpc({
  name: "context.provider.usage.request",
  input: z.object({ providerId: z.string().min(1), sessionId: z.string().min(1) }).strict(),
  output: contextResult(ContextUsageReportSchema.nullable()),
});
