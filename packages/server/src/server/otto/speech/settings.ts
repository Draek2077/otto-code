import { createHash } from "node:crypto";
import type { SpeechCredentialIntent, SpeechSettings } from "@getpaseo/plugin/otto/speech";
import { PersistedConfigSchema, type PersistedConfig } from "../../persisted-config.js";
import { resolveSpeechConfig } from "../../speech/speech-config-resolver.js";
import {
  DEFAULT_LOCAL_STT_MODEL,
  DEFAULT_LOCAL_TTS_MODEL,
  LocalSttModelIdSchema,
  LocalTtsModelIdSchema,
} from "../../speech/providers/local/models.js";
import { defaultLocalTtsSpeaker, localTtsSpeaker, localTtsVoices } from "./model-catalog.js";
import { readPreservedSpeechSelection, restoreSpeechSelection } from "./selection.js";

export function speechRevision(persisted: PersistedConfig, home: string): string {
  return createHash("sha256")
    .update(JSON.stringify([persisted, readPreservedSpeechSelection(home)]))
    .digest("hex");
}

export function speechSettings(
  home: string,
  env: NodeJS.ProcessEnv,
  saved: PersistedConfig,
): SpeechSettings {
  const persisted = restoreSpeechSelection(saved, readPreservedSpeechSelection(home));
  const resolved = resolveSpeechConfig({ paseoHome: home, env, persisted });
  const providers = resolved.speech.providers;
  return {
    dictation: {
      enabled: providers.dictationStt.enabled !== false,
      ...readStt(persisted, resolved, "dictation"),
    },
    voice: {
      enabled: providers.voiceTts.enabled !== false,
      turnDetection: providers.voiceTurnDetection.provider,
      stt: readStt(persisted, resolved, "voice"),
      tts:
        providers.voiceTts.provider === "local"
          ? readLocalTts(persisted, resolved)
          : readCloudTts(persisted, resolved),
    },
    openai: {
      sttBaseUrl: readUrl(persisted, env, "stt"),
      ttsBaseUrl: readUrl(persisted, env, "tts"),
    },
  };
}

type ResolvedSpeech = ReturnType<typeof resolveSpeechConfig>;
function readStt(
  persisted: PersistedConfig,
  resolved: ResolvedSpeech,
  role: "dictation" | "voice",
): SpeechSettings["voice"]["stt"] {
  const selected =
    role === "dictation" ? persisted.features?.dictation?.stt : persisted.features?.voiceMode?.stt;
  const provider =
    role === "dictation"
      ? resolved.speech.providers.dictationStt.provider
      : resolved.speech.providers.voiceStt.provider;
  const local = resolved.speech.local?.models;
  const localModel = role === "dictation" ? local?.dictationStt : local?.voiceStt;
  const model = recognitionModel(
    provider,
    localModel,
    selected?.model,
    (role === "dictation" ? resolved.openai?.dictationStt : resolved.openai?.stt)?.model,
  );
  return { provider, model, language: resolved.speech.sttLanguages?.[role] ?? "en" };
}
function recognitionModel(
  provider: "local" | "openai",
  local: string | undefined,
  selected: string | undefined,
  cloud: string | undefined,
) {
  if (provider === "local") return local ?? selected ?? DEFAULT_LOCAL_STT_MODEL;
  return cloud ?? selected ?? "whisper-1";
}
function readLocalTts(
  persisted: PersistedConfig,
  resolved: ResolvedSpeech,
): SpeechSettings["voice"]["tts"] {
  const selected = persisted.features?.voiceMode?.tts;
  const local = resolved.speech.local?.models;
  const model = LocalTtsModelIdSchema.parse(
    local?.voiceTts ?? selected?.model ?? DEFAULT_LOCAL_TTS_MODEL,
  );
  const speaker =
    local?.voiceTtsSpeakerId ??
    (selected?.provider === "local" ? selected.speakerId : undefined) ??
    defaultLocalTtsSpeaker(model);
  return {
    provider: "local",
    model,
    voice: localTtsVoices(model)[speaker] ?? String(speaker),
    speed: local?.voiceTtsSpeed ?? selected?.speed ?? 1,
  };
}
function readCloudTts(
  persisted: PersistedConfig,
  resolved: ResolvedSpeech,
): SpeechSettings["voice"]["tts"] {
  const selected = persisted.features?.voiceMode?.tts;
  const cloud = resolved.openai?.tts;
  return {
    provider: "openai",
    model: cloud?.model ?? selected?.model ?? "tts-1",
    voice:
      cloud?.voice ?? (selected?.provider === "openai" ? selected.voice : undefined) ?? "alloy",
    speed: cloud?.speed ?? selected?.speed ?? 1,
  };
}
function connectionFor(persisted: PersistedConfig, endpoint: "stt" | "tts") {
  const features = persisted.features;
  const voice = features?.voiceMode?.[endpoint];
  if (voice?.provider === "openai") return voice;
  const dictation = features?.dictation?.stt;
  if (endpoint === "stt" && dictation?.provider === "openai") return dictation;
  const saved = persisted.providers?.ottoSpeech;
  if (endpoint === "stt") return saved?.voiceStt ?? saved?.dictationStt ?? saved?.stt;
  return saved?.tts;
}

function readUrl(persisted: PersistedConfig, env: NodeJS.ProcessEnv, endpoint: "stt" | "tts") {
  const provider = persisted.providers?.ottoSpeech;
  const values = [
    connectionFor(persisted, endpoint)?.baseUrl,
    env[endpoint === "stt" ? "OPENAI_STT_BASE_URL" : "OPENAI_TTS_BASE_URL"],
    provider?.baseUrl,
    env.OPENAI_BASE_URL,
  ];
  return values.find((value) => value?.trim())?.trim() ?? "https://api.openai.com/v1";
}

export function speechCredential(
  persisted: PersistedConfig,
  env: NodeJS.ProcessEnv,
  endpoint: "stt" | "tts",
) {
  const openai = persisted.providers?.ottoSpeech;
  const stored = Boolean(connectionFor(persisted, endpoint)?.apiKey?.trim());
  if (stored) return { stored, effectiveSource: "stored" as const };
  if (env[endpoint === "stt" ? "OPENAI_STT_API_KEY" : "OPENAI_TTS_API_KEY"]?.trim())
    return { stored, effectiveSource: "environment" as const };
  if (openai?.apiKey?.trim()) return { stored, effectiveSource: "shared" as const };
  return {
    stored,
    effectiveSource: env.OPENAI_API_KEY?.trim() ? ("environment" as const) : ("none" as const),
  };
}

function credentialPatch(
  current: { apiKey?: string; baseUrl?: string } | undefined,
  intent: SpeechCredentialIntent,
) {
  const result = { ...current };
  if (intent.kind === "replace") {
    if (!intent.value.trim()) throw new Error("Enter an API key, or explicitly choose Remove.");
    result.apiKey = intent.value.trim();
  }
  if (intent.kind === "remove") delete result.apiKey;
  return result;
}

function endpointUrl(value: string) {
  const url = new URL(value);
  if (
    !new Set(["http:", "https:"]).has(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Use an HTTP or HTTPS API URL without credentials, query parameters or a fragment.",
    );
}

/** Persist changed known leaves only. In particular, a form must not copy an
 * environment default into disk or erase confidence thresholds, LLM settings,
 * shared provider credentials, or the old-model preservation sidecar.
 */
export function patchSpeechSettings(input: {
  persisted: PersistedConfig;
  previous: SpeechSettings;
  next: SpeechSettings;
  credentials: { stt: SpeechCredentialIntent; tts: SpeechCredentialIntent };
  overrides: readonly string[];
}): PersistedConfig {
  const { persisted, previous, next } = input;
  validateSpeechSettings(next);
  const result = structuredClone(persisted);
  const features = (result.features ??= {});
  const dictation = (features.dictation ??= {});
  const voice = (features.voiceMode ??= {});
  const inactive = { ...result.providers?.ottoSpeech };
  function changed<T>(path: string, value: T, before: T) {
    if (value === before) return false;
    if (input.overrides.includes(path))
      throw new Error("This speech setting is controlled by the host environment.");
    return true;
  }
  if (changed("features.dictation.enabled", next.dictation.enabled, previous.dictation.enabled))
    dictation.enabled = next.dictation.enabled;
  if (changed("features.voiceMode.enabled", next.voice.enabled, previous.voice.enabled))
    voice.enabled = next.voice.enabled;
  if (
    changed(
      "features.voiceMode.turnDetection.provider",
      next.voice.turnDetection,
      previous.voice.turnDetection,
    )
  )
    voice.turnDetection = { ...voice.turnDetection, provider: next.voice.turnDetection };

  // Leave unrelated per-site keys and URLs alone. Only an explicit edit of the
  // shared Otto endpoint should change both configured recognition sites.
  interface Connection {
    baseUrl?: string;
    apiKey?: string;
  }
  function connection(kind: "stt" | "tts", current?: Connection) {
    const url = kind === "stt" ? "sttBaseUrl" : "ttsBaseUrl";
    const intent = input.credentials[kind];
    const value = credentialPatch(
      current ? { apiKey: current.apiKey, baseUrl: current.baseUrl } : undefined,
      intent,
    );
    if (next.openai[url] !== previous.openai[url]) value.baseUrl = next.openai[url];
    return value;
  }
  function updateDormantConnections() {
    for (const kind of ["stt", "tts"] as const) {
      const url = kind === "stt" ? "sttBaseUrl" : "ttsBaseUrl";
      if (input.credentials[kind].kind === "keep" && next.openai[url] === previous.openai[url])
        continue;
      inactive[kind] = connection(kind, inactive[kind]);
      if (kind === "stt") {
        for (const key of ["dictationStt", "voiceStt"] as const) {
          if (inactive[key]) inactive[key] = connection(kind, inactive[key]);
        }
      }
    }
  }
  updateDormantConnections();
  function restore(kind: "stt" | "tts") {
    const saved = inactive[kind];
    const apiKey = saved?.apiKey ?? inactive.apiKey;
    const baseUrl = saved?.baseUrl ?? inactive.baseUrl;
    return connection(kind, {
      ...(apiKey ? { apiKey } : {}),
      ...(baseUrl ? { baseUrl } : {}),
    });
  }
  function recognitionFields(model?: string, language?: string) {
    return { ...(model ? { model } : {}), ...(language ? { language } : {}) };
  }
  function recognition(
    role: "dictation" | "voiceMode",
    target: typeof dictation.stt,
    selected: SpeechSettings["voice"]["stt"],
    prior: SpeechSettings["voice"]["stt"],
  ): typeof dictation.stt {
    const path = "features." + role + ".stt.";
    const switched = changed(path + "provider", selected.provider, prior.provider);
    const modelChanged = changed(path + "model", selected.model, prior.model);
    const languageChanged = changed(path + "language", selected.language, prior.language);
    const confidence = role === "dictation" ? "dictationConfidence" : "voiceConfidence";
    const site = role === "dictation" ? "dictationStt" : "voiceStt";
    if (!target && !switched && !modelChanged && !languageChanged && selected.provider === "local")
      return;
    const model = modelChanged ? selected.model : target?.model;
    const language = languageChanged ? selected.language : target?.language;
    const fields = recognitionFields(model, language);
    if (selected.provider === "local") {
      if (target?.provider === "openai") {
        if (target.confidenceThreshold !== undefined)
          inactive[confidence] = target.confidenceThreshold;
        // A dictation key must never follow another site's URL when local speech is toggled.
        inactive[site] = connection("stt", target);
      }
      return { provider: "local", ...fields };
    }
    if (target?.provider === "openai")
      return {
        provider: "openai",
        ...connection("stt", target),
        ...fields,
        confidenceThreshold: target.confidenceThreshold,
      };
    const saved = inactive[site] ?? restore("stt");
    delete inactive[site];
    return { provider: "openai", ...saved, ...fields, confidenceThreshold: inactive[confidence] };
  }
  dictation.stt = recognition("dictation", dictation.stt, next.dictation, previous.dictation);
  voice.stt = recognition("voiceMode", voice.stt, next.voice.stt, previous.voice.stt);
  function synthesis() {
    const selected = next.voice.tts;
    const prior = previous.voice.tts;
    const current = voice.tts;
    const path = "features.voiceMode.tts.";
    const switched = changed(path + "provider", selected.provider, prior.provider);
    const modelChanged = changed(path + "model", selected.model, prior.model);
    const speedChanged = changed(path + "speed", selected.speed, prior.speed);
    const voiceChanged = changed(
      path + (selected.provider === "local" ? "speakerId" : "voice"),
      selected.voice,
      prior.voice,
    );
    const newSpeaker = switched || voiceChanged || modelChanged;
    if (!current && !newSpeaker && !speedChanged && selected.provider === "local") return;
    const model = modelChanged ? selected.model : current?.model;
    const speed = speedChanged ? selected.speed : current?.speed;
    const fields = { ...(model ? { model } : {}), ...(speed !== undefined ? { speed } : {}) };
    if (selected.provider === "local") {
      voice.tts = { provider: "local", ...fields, ...localSpeaker(current, newSpeaker) };
    } else {
      voice.tts = {
        provider: "openai",
        ...fields,
        ...cloudSpeaker(current, switched || voiceChanged),
      };
    }
  }
  function localSpeaker(current: typeof voice.tts, changedSpeaker: boolean) {
    if (current?.provider === "openai") {
      if (current.voice) inactive.voice = current.voice;
      inactive.tts = connection("tts", current);
    }
    const selected = next.voice.tts;
    if (changedSpeaker) {
      return {
        speakerId: localTtsSpeaker(LocalTtsModelIdSchema.parse(selected.model), selected.voice),
      };
    }
    return current?.provider === "local" && current.speakerId !== undefined
      ? { speakerId: current.speakerId }
      : {};
  }
  function cloudSpeaker(current: typeof voice.tts, changedSpeaker: boolean) {
    if (current?.provider === "local" && current.speakerId !== undefined)
      inactive.speakerId = current.speakerId;
    const cloud = current?.provider === "openai" ? current : undefined;
    const speaker = changedSpeaker ? next.voice.tts.voice : cloud?.voice;
    return {
      ...(cloud ? connection("tts", cloud) : restore("tts")),
      ...(speaker ? { voice: speaker } : {}),
    };
  }
  synthesis();
  if (Object.keys(inactive).length) (result.providers ??= {}).ottoSpeech = inactive;
  else if (result.providers) delete result.providers.ottoSpeech;
  PersistedConfigSchema.parse(result);
  return result;
}

function validateSpeechSettings(next: SpeechSettings) {
  endpointUrl(next.openai.sttBaseUrl);
  endpointUrl(next.openai.ttsBaseUrl);
  for (const selection of [next.dictation, next.voice.stt]) {
    if (selection.provider === "local") LocalSttModelIdSchema.parse(selection.model);
  }
  if (next.voice.tts.provider === "local")
    localTtsSpeaker(LocalTtsModelIdSchema.parse(next.voice.tts.model), next.voice.tts.voice);
}
