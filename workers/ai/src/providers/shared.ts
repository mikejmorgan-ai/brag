import { z } from "zod";
import { BlockedError, JobError, type LlmProvider } from "@brag/contracts";

/** The provider answered, but not with what was asked for. The caller may ask once more. */
export class InvalidOutputError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) { super("The AI provider's answer didn't match the required format."); this.name = "InvalidOutputError"; this.problems = problems; }
}
export interface ProviderOptions { apiKey: string; model: string; fetch?: typeof fetch }
export type RealProviderId = Exclude<LlmProvider["id"], "fixture">;

/** Every adapter returns through here, whatever the provider promises about its own output. */
export function parseOutput<T extends z.ZodType>(schema: T, text: string | null | undefined): z.infer<T> {
  let value: unknown;
  try { value = JSON.parse((text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { throw new InvalidOutputError(["The answer wasn't valid JSON."]); }
  const r = schema.safeParse(value);
  if (!r.success) throw new InvalidOutputError(r.error.issues.slice(0, 12).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`));
  return r.data;
}

/** Provider messages can repeat the request or part of a key, so only the status is used. */
export function httpError(status: number): Error {
  if (status === 401 || status === 403) return new BlockedError("missing_llm_credentials", "The AI provider didn't accept the key.");
  if (status === 404) return new BlockedError("model_not_configured", "The AI provider doesn't offer the chosen model.");
  if (status === 408 || status === 429 || status >= 500) return new JobError("provider_busy", "The AI provider is busy. Try again in a minute.", true);
  return new JobError("provider_refused", "The AI provider refused the request.");
}
export const unreachable = () => new JobError("provider_unreachable", "The AI provider couldn't be reached.", true);
export const modelMissing = () => new BlockedError("model_not_configured", "The AI provider doesn't offer the chosen model.");

export async function requestJson<T extends z.ZodType>(o: ProviderOptions, url: string, init: RequestInit & { signal: AbortSignal }, reply: T): Promise<z.infer<T>> {
  let r: Response;
  // A redirect would carry the key to another address.
  try { r = await (o.fetch ?? fetch)(url, { ...init, redirect: "error" }); } catch { init.signal.throwIfAborted(); throw unreachable(); }
  if (!r.ok) throw httpError(r.status);
  let body: unknown;
  try { body = await r.json(); } catch { init.signal.throwIfAborted(); throw unreachable(); }
  const parsed = reply.safeParse(body);
  if (!parsed.success) throw new InvalidOutputError(["The AI provider's reply had an unexpected shape."]);
  return parsed.data;
}

const DROP = new Set(["$schema", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "pattern", "format", "default"]);
/** JSON Schema without limits that some providers refuse. Zod still enforces every one of them on the answer. */
export function plainSchema(schema: z.ZodType): Record<string, unknown> {
  const walk = (v: unknown, names = false): unknown => Array.isArray(v) ? v.map((x) => walk(x))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => names || !DROP.has(k)).map(([k, x]) => [k, walk(x, !names && k === "properties")])) : v;
  return walk(z.toJSONSchema(schema)) as Record<string, unknown>;
}
export const MAX_OUTPUT_TOKENS = 16_000;
