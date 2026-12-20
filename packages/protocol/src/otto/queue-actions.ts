import { z } from "zod";

// Address the visible neighbor (or entire visible order) so stale edits can be rejected atomically.
export const queueActionRequests = [
  z.object({
    type: z.literal("agent.queue.move.request"),
    requestId: z.string(),
    agentId: z.string().min(1),
    messageId: z.string().min(1),
    step: z.union([z.literal(-1), z.literal(1)]),
    expectedNeighborId: z.string().min(1),
  }),
  z.object({
    type: z.literal("agent.queue.send_all.request"),
    requestId: z.string(),
    agentId: z.string().min(1),
    messageIds: z.array(z.string().min(1)).min(1),
    activeTurnBehavior: z.enum(["interrupt", "steer"]),
  }),
] as const;

export const queueActionResponses = [
  z.object({
    type: z.literal("agent.queue.move.response"),
    payload: z.object({ requestId: z.string(), moved: z.boolean() }),
  }),
  z.object({
    type: z.literal("agent.queue.send_all.response"),
    payload: z.object({ requestId: z.string(), sent: z.boolean() }),
  }),
] as const;
