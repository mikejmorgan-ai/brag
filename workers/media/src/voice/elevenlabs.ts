import { z } from "zod";
import { JobError, type SpeechRequest, type SpeechResult, type TtsProvider, type Voice } from "@brag/contracts";
import { wordsFromCharacters } from "./align.ts";

/**
 * Checked against elevenlabs.io/docs in December 2026:
 * POST /v1/text-to-speech/{voice_id}/with-timestamps, GET /v2/voices, and the error table.
 */
const OUTPUT_FORMAT = "mp3_44100_128"; // The documented default. Higher rates need a paid tier.
/**
 * A warm product narrator, not a flat reading: more range than the default, a touch faster. ElevenLabs applies speed from
 * 0.7 to 1.2 on the Multilingual v2 and Flash v2.5 models. Style is for Multilingual v2; Flash doesn't take it.
 */
export const voiceSettings = (model: string) => ({ stability: 0.4, similarity_boost: 0.8, speed: 1.1, ...(model === "eleven_multilingual_v2" ? { style: 0.35, use_speaker_boost: true } : {}) });
/** The narrators the owner picked, offered first. The first is the default. */
export const FEATURED_VOICES = [
  { id: "6F5Zhi321D3Oq7v1oNT4", name: "Hank, deep and engaging narrator" },
  { id: "UgBBYS2sOqTuMpoF3BR0", name: "Mark" },
  { id: "kdmDKE6EkgrWrrykO9Qt", name: "Alexandra" },
] as const;
const MAX_BODY = 40 * 1024 * 1024;
const numbers = z.array(z.number());
const speech = z.object({
  audio_base64: z.string().min(1),
  alignment: z.object({ characters: z.array(z.string()), character_start_times_seconds: numbers, character_end_times_seconds: numbers }).nullish(),
});
const voicePage = z.object({
  voices: z.array(z.object({ voice_id: z.string().min(1).max(120), name: z.string(), preview_url: z.string().nullish(),
    labels: z.record(z.string(), z.unknown()).nullish(), verified_languages: z.array(z.object({ language: z.string() })).nullish() })),
  has_more: z.boolean(), next_page_token: z.string().nullish(),
});
const problem = z.object({ detail: z.object({ code: z.string().optional(), status: z.string().optional() }) });

export interface ElevenLabsOptions {
  apiKey: string; model: string;
  /** US dollars per 1,000 characters billed. ElevenLabs prices by plan and doesn't return a price, so the operator sets it. */
  usdPer1000?: number | null;
  baseUrl?: string; timeoutMs?: number;
}

export class ElevenLabsProvider implements TtsProvider {
  readonly id = "elevenlabs" as const;
  readonly #o: Required<ElevenLabsOptions>;
  constructor(o: ElevenLabsOptions) { this.#o = { usdPer1000: null, baseUrl: "https://api.elevenlabs.io", timeoutMs: 120_000, ...o }; }

  async listVoices(signal: AbortSignal): Promise<Voice[]> {
    const out: Voice[] = [];
    let token: string | null = null;
    for (let page = 0; page < 5; page++) {
      const q = new URLSearchParams({ page_size: "100", sort: "name", sort_direction: "asc", include_total_count: "false", ...(token ? { next_page_token: token } : {}) });
      const { json } = await this.#call(`/v2/voices?${q}`, { method: "GET" }, signal);
      const r = voicePage.safeParse(json);
      if (!r.success) throw badResponse();
      for (const v of r.data.voices) if (!out.some((x) => x.id === v.voice_id)) {
        const label = v.labels?.language;
        out.push({ id: v.voice_id, name: v.name.slice(0, 120), language: v.verified_languages?.[0]?.language ?? (typeof label === "string" ? label : null), previewUrl: v.preview_url ?? null });
      }
      token = r.data.has_more ? r.data.next_page_token ?? null : null;
      if (!token) break;
    }
    // Offered even when the account doesn't list one yet; using it then says plainly that it isn't available.
    const featured = FEATURED_VOICES.map((f) => ({ language: "en", previewUrl: null, ...out.find((v) => v.id === f.id), ...f }));
    return [...featured, ...out.filter((v) => !FEATURED_VOICES.some((f) => f.id === v.id))];
  }

  async synthesize({ text, voiceId, signal }: SpeechRequest): Promise<SpeechResult> {
    const { json, headers } = await this.#call(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=${OUTPUT_FORMAT}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, model_id: this.#o.model, voice_settings: voiceSettings(this.#o.model) }) }, signal);
    const r = speech.safeParse(json);
    if (!r.success) throw badResponse();
    const audio = new Uint8Array(Buffer.from(r.data.audio_base64, "base64"));
    if (audio.byteLength < 200) throw badResponse();
    const a = r.data.alignment;
    const billed = Number(headers.get("character-cost") ?? NaN);
    const characters = [...text].length;
    return {
      audio, mimeType: "audio/mpeg", characters,
      alignment: a ? wordsFromCharacters(text, a.characters, a.character_start_times_seconds, a.character_end_times_seconds) : null,
      estimatedCostUsd: this.#o.usdPer1000 === null ? null : ((Number.isFinite(billed) ? billed : characters) / 1000) * this.#o.usdPer1000,
      config: { model: this.#o.model, ...voiceSettings(this.#o.model), outputFormat: OUTPUT_FORMAT, endpoint: "v1/text-to-speech/with-timestamps", ...(Number.isFinite(billed) ? { billedCharacters: billed } : {}) },
    };
  }

  async #call(path: string, init: { method: string; headers?: Record<string, string>; body?: string }, signal: AbortSignal) {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(this.#o.timeoutMs)]);
    try {
      // No redirects: the key must only ever reach the configured host.
      const res = await fetch(`${this.#o.baseUrl}${path}`, { ...init, headers: { ...init.headers, "xi-api-key": this.#o.apiKey, accept: "application/json" }, signal: limit, redirect: "error" });
      const text = await readLimited(res);
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { if (res.ok) throw badResponse(); }
      if (!res.ok) throw providerError(res.status, json);
      return { json, headers: res.headers };
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      if (e instanceof JobError) throw e;
      if (limit.aborted) throw new JobError("tts_timeout", "The voice provider took too long to answer.", true);
      throw new JobError("tts_unreachable", "The voice provider couldn't be reached.", true);
    }
  }
}

const badResponse = () => new JobError("tts_bad_response", "The voice provider sent back something Brag couldn't use.", true);
async function readLimited(res: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) { size += chunk.byteLength; if (size > MAX_BODY) throw badResponse(); parts.push(chunk); }
  return Buffer.concat(parts).toString("utf8");
}
/** Provider text is never passed on: it can quote account details. Only our own wording reaches users. */
export function providerError(status: number, body: unknown): JobError {
  const d = problem.safeParse(body);
  const code = d.success ? d.data.detail.code ?? d.data.detail.status ?? "" : "";
  if (code === "insufficient_credits" || code === "quota_exceeded" || status === 402) return new JobError("tts_quota", "The voice provider account is out of credits.");
  if (code === "daily_generation_limit_reached") return new JobError("tts_daily_limit", "The voice provider's daily limit was reached. Try again tomorrow.");
  if (status === 429) return new JobError("tts_rate_limited", "The voice provider is busy. Wait a minute and try again.", true);
  if (code === "voice_not_found" || code === "invalid_voice_id" || code === "voice_access_denied") return new JobError("tts_voice_unavailable", "That voice isn't available any more. Choose another one.");
  if (code === "model_not_found" || code === "unsupported_model" || code === "model_access_denied") return new JobError("tts_model_unavailable", "The voice model set for this worker isn't available.");
  if (code === "text_too_long") return new JobError("tts_text_too_long", "This scene's narration is too long for the voice model. Shorten it.");
  if (status === 401 || status === 403) return new JobError("tts_unauthorized", "The voice provider rejected Brag's key or its permissions.");
  if (status >= 500) return new JobError("tts_unavailable", "The voice provider is having trouble. Try again shortly.", true);
  return new JobError("tts_rejected", "The voice provider rejected this narration.");
}
