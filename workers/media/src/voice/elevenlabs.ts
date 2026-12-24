import { JobError, type Alignment, type SpeechRequest, type SpeechResult, type TtsProvider, type Voice } from "@brag/contracts";

const API = "https://api.elevenlabs.io";
export const OUTPUT_FORMAT = "mp3_44100_128";
export interface ElevenLabsOptions {
  apiKey: string;
  /** Always chosen by the operator. There is no default. */
  model: string;
  /** What the operator's plan charges. Left out, cost is reported as unknown. */
  usdPer1000Characters?: number | null;
  fetch?: typeof fetch;
}

interface ErrorDetail { type?: string; code?: string; status?: string }
/** Turns the provider's answer into something a founder can act on. Its own message is never shown: it can name the account. */
export function speechError(status: number, detail: ErrorDetail): JobError {
  const code = detail.code ?? detail.status ?? "";
  if (code === "quota_exceeded" || detail.type === "payment_required" || status === 402) return new JobError("voice_quota", "The voice provider's credit has run out. No narration was made.");
  if (code === "voice_not_found" || status === 404) return new JobError("voice_not_found", "That voice isn't available anymore. Choose another one.");
  if (status === 401 || status === 403) return new JobError("voice_access", "The voice provider refused Brag's access. An administrator needs to check the key.");
  if (status === 429) return new JobError("voice_rate_limited", /concurrent/.test(code) ? "The voice provider is handling too many requests from Brag right now. Try again in a minute." : "The voice provider is busy right now. Try again in a minute.", true);
  if (status >= 500) return new JobError("voice_unavailable", "The voice provider isn't responding. Try again in a few minutes.", true);
  return new JobError("voice_rejected", "The voice provider couldn't use this text or voice. Edit the script or choose another voice.");
}

interface Characters { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }
/** Groups the provider's character times into words. Returns null unless they cover exactly the text that was sent. */
export function wordsFromCharacters(text: string, a: Characters | null | undefined): Alignment | null {
  if (!a || a.characters.join("") !== text || a.characters.length !== a.character_start_times_seconds.length || a.characters.length !== a.character_end_times_seconds.length) return null;
  const words: Alignment["words"] = [];
  let open = false, before = 0;
  for (const [i, ch] of a.characters.entries()) {
    const startMs = Math.round(a.character_start_times_seconds[i]! * 1000), endMs = Math.round(a.character_end_times_seconds[i]! * 1000);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs || startMs < before) return null;
    before = startMs;
    if (/^\s+$/.test(ch)) { open = false; continue; }
    if (open) { const w = words.at(-1)!; w.text += ch; w.endMs = endMs; } else words.push({ text: ch, startMs, endMs });
    open = true;
  }
  return words.length ? { words } : null;
}

export class ElevenLabs implements TtsProvider {
  readonly id = "elevenlabs";
  readonly #o: ElevenLabsOptions;
  constructor(options: ElevenLabsOptions) { this.#o = options; }

  async #call(path: string, signal: AbortSignal, body?: object): Promise<unknown> {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    let r: Response;
    try {
      r = await (this.#o.fetch ?? fetch)(`${API}${path}`, { method: body ? "POST" : "GET", redirect: "error", signal: limit, headers: { "xi-api-key": this.#o.apiKey, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (r.ok) return await r.json();
    } catch { signal.throwIfAborted(); throw new JobError("voice_unavailable", "The voice provider isn't responding. Try again in a few minutes.", true); }
    const data = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    const detail = data?.detail && typeof data.detail === "object" && !Array.isArray(data.detail) ? (data.detail as ErrorDetail) : {};
    console.error(JSON.stringify({ level: "warn", msg: "voice provider error", status: r.status, type: detail.type, code: detail.code ?? detail.status }));
    throw speechError(r.status, detail);
  }

  async listVoices(signal: AbortSignal): Promise<Voice[]> {
    const out: Voice[] = [];
    let token = "";
    for (let page = 0; page < 5; page++) {
      const r = (await this.#call(`/v2/voices?page_size=100${token ? `&next_page_token=${encodeURIComponent(token)}` : ""}`, signal)) as { voices?: { voice_id: string; name: string; labels?: Record<string, string>; preview_url?: string | null }[]; has_more?: boolean; next_page_token?: string | null };
      for (const v of r.voices ?? []) out.push({ id: v.voice_id, name: v.name, language: v.labels?.language ?? null, previewUrl: v.preview_url ?? null });
      if (!r.has_more || !r.next_page_token) break;
      token = r.next_page_token;
    }
    return out;
  }

  async synthesize({ text, voiceId, signal }: SpeechRequest): Promise<SpeechResult> {
    const r = (await this.#call(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=${OUTPUT_FORMAT}`, signal, { text, model_id: this.#o.model })) as { audio_base64?: string; alignment?: Characters | null };
    if (!r.audio_base64) throw new JobError("voice_empty", "The voice provider returned no audio. Try again.", true);
    const price = this.#o.usdPer1000Characters, characters = [...text].length;
    // `alignment` is timed against the text as sent; `normalized_alignment` spells out numbers and wouldn't match the script.
    return { audio: new Uint8Array(Buffer.from(r.audio_base64, "base64")), mimeType: "audio/mpeg", alignment: wordsFromCharacters(text, r.alignment), characters, estimatedCostUsd: price == null ? null : (characters / 1000) * price, config: this.config() };
  }
  config() { return { model: this.#o.model, outputFormat: OUTPUT_FORMAT }; }
}

export function voiceFromEnv(env: Record<string, string | undefined>): { provider: TtsProvider & { config(): SpeechResult["config"] } } | { missing: "missing_tts_credentials" | "model_not_configured" } {
  if (!env.ELEVENLABS_API_KEY) return { missing: "missing_tts_credentials" };
  if (!env.BRAG_TTS_MODEL) return { missing: "model_not_configured" };
  const price = Number(env.BRAG_TTS_USD_PER_1000_CHARACTERS || NaN);
  return { provider: new ElevenLabs({ apiKey: env.ELEVENLABS_API_KEY, model: env.BRAG_TTS_MODEL, usdPer1000Characters: price >= 0 ? price : null }) };
}
