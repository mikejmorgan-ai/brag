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
