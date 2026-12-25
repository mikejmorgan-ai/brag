import type { z } from "zod";
import type { Alignment } from "./production.ts";

export interface StructuredRequest<T extends z.ZodType> {
  schema: T;
  schemaName: string;
  /** Trusted instructions. */
  system: string;
  /** Data for the task. Page content goes here, wrapped as untrusted, never in `system`. */
  input: string;
  signal: AbortSignal;
}
export interface LlmProvider {
  readonly id: "anthropic" | "gemini" | "xai" | "deepseek" | "fixture";
  readonly model: string;
  /** Confirms the key works and the configured model exists. */
  verify(signal: AbortSignal): Promise<void>;
  generate<T extends z.ZodType>(request: StructuredRequest<T>): Promise<z.infer<T>>;
}

export interface Voice { id: string; name: string; language: string | null; previewUrl: string | null }
/**
 * The only provider voices anyone may list or use: the narrators the owner picked, the first being the default.
 * The operator's voice account holds others, including any private or cloned voice, which stay out of reach.
 */
export const APPROVED_VOICES = [
  { id: "6F5Zhi321D3Oq7v1oNT4", name: "Hank, deep and engaging narrator" },
  { id: "UgBBYS2sOqTuMpoF3BR0", name: "Mark" },
  { id: "kdmDKE6EkgrWrrykO9Qt", name: "Alexandra" },
] as const;
export const isApprovedVoice = (id: string): boolean => APPROVED_VOICES.some((v) => v.id === id);
export interface SpeechRequest { text: string; voiceId: string; signal: AbortSignal }
export interface SpeechResult {
  audio: Uint8Array;
  mimeType: "audio/mpeg" | "audio/wav";
  /** null when the provider returned no timings. */
  alignment: Alignment | null;
  characters: number;
  /** null when the provider's price isn't known. */
  estimatedCostUsd: number | null;
  /** Exact request settings, without credentials. */
  config: Record<string, string | number | boolean>;
}
export interface TtsProvider {
  readonly id: "elevenlabs" | "fixture";
  listVoices(signal: AbortSignal): Promise<Voice[]>;
  synthesize(request: SpeechRequest): Promise<SpeechResult>;
}
