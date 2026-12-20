import { z } from "zod";

// Kept only in the daemon's persisted config. Never include connection data in an RPC.
const endpoint = z.object({ apiKey: z.string().optional(), baseUrl: z.string().optional() });
export const preservedSpeechSettings = endpoint.extend({
  stt: endpoint.optional(),
  dictationStt: endpoint.optional(),
  voiceStt: endpoint.optional(),
  tts: endpoint.optional(),
  dictationConfidence: z.number().optional(),
  voiceConfidence: z.number().optional(),
  voice: z.string().optional(),
  speakerId: z.number().int().optional(),
});

// Capture settings that the per-site schemas no longer accept. A dormant credential
// is never selected by environment-only overrides or included in a client snapshot.
export function preserveSpeechSettings(
  legacy: Record<string, unknown> | undefined,
  previous: unknown,
  features: Record<string, unknown> | undefined,
) {
  const site = z.object({
    provider: z.string().optional(),
    voice: z.string().optional(),
    speakerId: z.number().int().optional(),
    confidenceThreshold: z.number().optional(),
  });
  const config = z
    .object({
      dictation: z.object({ stt: site.optional() }).optional(),
      voiceMode: z.object({ stt: site.optional(), tts: site.optional() }).optional(),
    })
    .safeParse(features);
  const { voiceMode, dictation } = config.data ?? {};
  const { stt, tts } = voiceMode ?? {};
  const dt = dictation?.stt;
  const prior = preservedSpeechSettings.safeParse(previous);
  const shared = endpoint
    .extend({ stt: endpoint.optional(), tts: endpoint.optional() })
    .safeParse(legacy);
  const saved = { ...prior.data, ...shared.data };
  if (dt?.provider !== "openai" && dt?.confidenceThreshold !== undefined)
    saved.dictationConfidence = dt.confidenceThreshold;
  if (stt?.provider !== "openai" && stt?.confidenceThreshold !== undefined)
    saved.voiceConfidence = stt.confidenceThreshold;
  if (tts?.provider !== "openai" && tts?.voice !== undefined) saved.voice = tts.voice;
  if (tts?.provider === "openai" && tts.speakerId !== undefined) saved.speakerId = tts.speakerId;
  return Object.keys(saved).length ? saved : undefined;
}
