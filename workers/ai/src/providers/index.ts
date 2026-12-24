import { BlockedError, type LlmProvider } from "@brag/contracts";
import { anthropicProvider } from "./anthropic.ts";
import { deepseekProvider, xaiProvider } from "./chat.ts";
import { geminiProvider } from "./gemini.ts";
import type { ProviderOptions, RealProviderId } from "./shared.ts";

/** The only providers configuration can choose. The test fixture isn't one of them. */
const PROVIDERS: Record<RealProviderId, { key: string; create: (o: ProviderOptions) => LlmProvider }> = {
  anthropic: { key: "ANTHROPIC_API_KEY", create: anthropicProvider },
  gemini: { key: "GEMINI_API_KEY", create: geminiProvider },
  xai: { key: "XAI_API_KEY", create: xaiProvider },
  deepseek: { key: "DEEPSEEK_API_KEY", create: deepseekProvider },
};

/** There is no default model: the operator names one, and verify() confirms it exists. */
export function providerFromEnv(env: Record<string, string | undefined> = process.env, fetcher?: typeof fetch): LlmProvider {
  const id = env.BRAG_LLM_PROVIDER?.trim() ?? "";
  if (!Object.hasOwn(PROVIDERS, id)) throw new BlockedError("missing_llm_credentials", id ? "BRAG_LLM_PROVIDER must be anthropic, gemini, xai or deepseek." : undefined);
  const { key, create } = PROVIDERS[id as RealProviderId];
  const apiKey = env[key]?.trim(), model = env.BRAG_LLM_MODEL?.trim();
  if (!apiKey) throw new BlockedError("missing_llm_credentials");
  if (!model) throw new BlockedError("model_not_configured");
  return create({ apiKey, model, ...(fetcher ? { fetch: fetcher } : {}) });
}
