import type { BlockedCode, TtsProvider } from "@brag/contracts";
import { ElevenLabsProvider } from "./elevenlabs.ts";
import { FixtureTtsProvider } from "./fixture.ts";

type Env = Record<string, string | undefined>;
/** Why no voice can be generated right now, or null. */
export function ttsUnavailable(env: Env = process.env): BlockedCode | null {
  if (fixtureOn(env)) return null;
  if (!env.ELEVENLABS_API_KEY?.trim()) return "missing_tts_credentials";
  return env.BRAG_TTS_MODEL?.trim() ? null : "model_not_configured";
}
const fixtureOn = (env: Env) => env.BRAG_FIXTURE_TTS === "1" && env.NODE_ENV !== "production";
export function createTtsProvider(env: Env = process.env): TtsProvider | null {
  if (fixtureOn(env)) return new FixtureTtsProvider();
  if (ttsUnavailable(env)) return null;
  const rate = Number(env.BRAG_TTS_USD_PER_1000_CHARACTERS || NaN);
  return new ElevenLabsProvider({ apiKey: env.ELEVENLABS_API_KEY!.trim(), model: env.BRAG_TTS_MODEL!.trim(), usdPer1000: rate > 0 ? rate : null });
}
