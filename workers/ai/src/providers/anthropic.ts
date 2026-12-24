import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { LlmProvider } from "@brag/contracts";
import { ANSWER_TIMEOUT_MS, InvalidOutputError, parseOutput, refused, statusError, unreachable, withDeadline, type ProviderOptions } from "./http.ts";

/** Claude, Messages API structured outputs (output_config.format). Thinking and effort stay at each model's default. */
export function anthropicProvider(o: ProviderOptions): LlmProvider {
  const client = new Anthropic({ apiKey: o.apiKey, authToken: null, ...(o.baseUrl ? { baseURL: o.baseUrl } : {}), maxRetries: 2, fetchOptions: { redirect: "error" } });
  const run = async <T>(signal: AbortSignal, ms: number, work: (s: AbortSignal) => Promise<T>) => withDeadline(signal, ms, async (s) => {
    try { return await work(s); }
    catch (e) {
      s.throwIfAborted();
      if (e instanceof Anthropic.APIConnectionError) throw unreachable();
      if (e instanceof Anthropic.APIError) throw e.status ? statusError(e.status) : unreachable();
      throw e;
    }
  });
  return {
    id: "anthropic", model: o.model,
    verify: (signal) => run(signal, 20_000, async (s) => { await client.models.retrieve(o.model, {}, { signal: s }); }),
    generate: (r) => run(r.signal, o.timeoutMs ?? ANSWER_TIMEOUT_MS, async (s) => {
      // Only the adapted schema is passed on, so parsing and its errors are handled the same way for every provider.
      const { type, schema } = zodOutputFormat(r.schema);
      const message = await client.messages.stream({
        model: o.model, max_tokens: 32_000, system: r.system, messages: [{ role: "user", content: r.input }], output_config: { format: { type, schema } },
      }, { signal: s }).finalMessage();
      if (message.stop_reason === "refusal") throw refused();
      if (message.stop_reason === "max_tokens") throw new InvalidOutputError(["The answer was cut off. Make it shorter."]);
      if (message.stop_reason !== "end_turn") throw new InvalidOutputError(["The answer didn't match the requested format."]);
      return parseOutput(r.schema, message.content.findLast((b) => b.type === "text")?.text ?? "");
    }),
  };
}
