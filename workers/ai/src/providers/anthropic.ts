import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { LlmProvider } from "@brag/contracts";
import { httpError, InvalidOutputError, MAX_OUTPUT_TOKENS, modelMissing, parseOutput, unreachable, type ProviderOptions } from "./shared.ts";

export function anthropicProvider(o: ProviderOptions): LlmProvider {
  // Address and credentials are explicit so nothing else in the environment can redirect them.
  const client = new Anthropic({ apiKey: o.apiKey, authToken: null, baseURL: "https://api.anthropic.com", maxRetries: 1, ...(o.fetch ? { fetch: o.fetch } : {}) });
  const translate = (e: unknown, signal: AbortSignal): Error => {
    signal.throwIfAborted();
    if (e instanceof Anthropic.APIConnectionError) return unreachable();
    if (e instanceof Anthropic.APIError && typeof e.status === "number") return httpError(e.status);
    return e instanceof Error ? e : new Error(String(e));
  };
  return {
    id: "anthropic", model: o.model,
    async verify(signal) {
      try {
        for await (const m of client.models.list({ limit: 1000 }, { signal })) if (m.id === o.model) return;
      } catch (e) { throw translate(e, signal); }
      throw modelMissing();
    },
    async generate({ schema, system, input, signal }) {
      let message: Anthropic.Message;
      try {
        message = await client.messages.create({ model: o.model, max_tokens: MAX_OUTPUT_TOKENS, system, messages: [{ role: "user", content: input }], output_config: { format: zodOutputFormat(schema) } }, { signal });
      } catch (e) { throw translate(e, signal); }
      if (message.stop_reason === "max_tokens") throw new InvalidOutputError(["The answer was cut off. Write less."]);
      return parseOutput(schema, message.content.map((b) => (b.type === "text" ? b.text : "")).join(""));
    },
  };
}
