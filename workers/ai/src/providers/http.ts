import { JobError } from "@brag/contracts";
import { z } from "zod";

/** The provider answered, but not with usable data. Carries what was wrong so one repair can be asked for. */
export class InvalidOutputError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) { super("The AI provider returned an unusable answer."); this.name = "InvalidOutputError"; this.problems = problems; }
}

export interface ProviderOptions {
  apiKey: string; model: string;
  /** Tests point this at a local server. */
  baseUrl?: string;
  /** Limit for one answer, retries included. Two answers must fit in the job's 300 seconds. */
  timeoutMs?: number;
  retryDelayMs?: number;
}
export const ANSWER_TIMEOUT_MS = 135_000;

/** One set of words for every provider. Response bodies are never included: they can echo the prompt or key details. */
export function statusError(status: number): JobError {
  if (status === 401 || status === 403) return new JobError("provider_auth", "The AI provider rejected Brag's key. Whoever runs the AI worker needs to check it.");
  if (status === 402) return new JobError("provider_quota", "The AI provider account is out of credit.");
  if (status === 404) return new JobError("model_not_found", "The AI model set for Brag isn't available from this provider.");
  if (status === 429) return new JobError("rate_limited", "The AI provider is busy. Try again in a few minutes.", true);
  if (status >= 500 || status === 408) return new JobError("provider_unavailable", "The AI provider isn't responding right now. Try again in a few minutes.", true);
  return new JobError("provider_rejected", `The AI provider didn't accept the request (${status}).`);
}
export const refused = () => new JobError("provider_refused", "The AI provider declined to write this. Change the brief or write the outline yourself.");
export const timedOut = () => new JobError("provider_timeout", "The AI provider took too long to answer.", true);
export const unreachable = () => new JobError("provider_unavailable", "The AI provider couldn't be reached.", true);

/** Runs `work` with one deadline, and reports cancellation as cancellation rather than as a provider fault. */
export async function withDeadline<T>(signal: AbortSignal, ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = AbortSignal.timeout(ms);
  try { return await work(AbortSignal.any([signal, limit])); }
  catch (e) { signal.throwIfAborted(); if (limit.aborted) throw timedOut(); throw e; }
}

export async function requestJson(url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: unknown }, signal: AbortSignal, retryDelayMs = 1500): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    let error: JobError, wait = retryDelayMs * 2 ** attempt;
    try {
      // Never follow a redirect: it would carry the key to another host.
      const res = await fetch(url, { method: init.method, redirect: "error", signal, headers: { ...init.headers, ...(init.body ? { "content-type": "application/json" } : {}) }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) });
      const text = await res.text();
      if (res.ok) { try { return JSON.parse(text); } catch { throw new InvalidOutputError(["The reply wasn't valid JSON."]); } }
      // Gemini reports a bad key as 400.
      error = statusError(res.status === 400 && text.includes("API_KEY_INVALID") ? 401 : res.status);
      const after = Number(res.headers.get("retry-after"));
      if (after > 0) wait = Math.min(after, 20) * 1000;
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof InvalidOutputError) throw e;
      error = unreachable();
    }
    if (!error.retryable || attempt >= 2) throw error;
    await new Promise<void>((resolve, reject) => {
      const stop = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, wait);
      signal.addEventListener("abort", stop, { once: true });
    });
  }
}

export function parseOutput<T extends z.ZodType>(schema: T, text: string): z.infer<T> {
  // Some models wrap JSON in a code fence even when asked not to.
  const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new InvalidOutputError([body ? "The answer wasn't valid JSON." : "The answer was empty."]); }
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  throw new InvalidOutputError(r.error.issues.slice(0, 12).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`));
}

/** JSON Schema without the listed keywords. The answer is still checked against the full schema afterwards. */
export function jsonSchema(schema: z.ZodType, drop: readonly string[] = []): Record<string, unknown> {
  const strip = (v: unknown, isProperties = false): unknown => Array.isArray(v) ? v.map((x) => strip(x))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => isProperties || (k !== "$schema" && !drop.includes(k))).map(([k, x]) => [k, strip(x, !isProperties && k === "properties")])) : v;
  return strip(z.toJSONSchema(schema)) as Record<string, unknown>;
}
