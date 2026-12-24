import { BlockedError, type BlockedCode, type LlmProvider } from "@brag/contracts";
import { anthropicProvider } from "./anthropic.ts";
import { deepseekProvider } from "./deepseek.ts";
import { fixtureProvider } from "./fixture.ts";
import { geminiProvider } from "./gemini.ts";
import type { ProviderOptions } from "./http.ts";
import { xaiProvider } from "./xai.ts";

const PROVIDERS = {
  anthropic: { key: "ANTHROPIC_API_KEY", create: anthropicProvider }, gemini: { key: "GEMINI_API_KEY", create: geminiProvider },
  xai: { key: "XAI_API_KEY", create: xaiProvider }, deepseek: { key: "DEEPSEEK_API_KEY", create: deepseekProvider },
} satisfies Record<string, { key: string; create: (o: ProviderOptions) => LlmProvider }>;
type Env = Record<string, string | undefined>;

/** Picks the configured provider or says what's missing. It never guesses a provider or a model. */
export function createProvider(env: Env = process.env): LlmProvider {
  const id = env.BRAG_LLM_PROVIDER?.trim().toLowerCase() ?? "";
  if (id === "fixture" && env.NODE_ENV !== "production") return fixtureProvider(env);
  const entry = Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id as keyof typeof PROVIDERS] : null;
  const apiKey = entry && env[entry.key]?.trim();
  if (!entry || !apiKey) throw new BlockedError("missing_llm_credentials");
  const model = env.BRAG_LLM_MODEL?.trim();
  if (!model) throw new BlockedError("model_not_configured");
  return entry.create({ apiKey, model });
}
export function providerProblem(env: Env = process.env): BlockedCode | null {
  try { createProvider(env); return null; } catch (e) { if (e instanceof BlockedError) return e.code; throw e; }
}
