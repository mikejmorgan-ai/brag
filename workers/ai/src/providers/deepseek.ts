import type { LlmProvider } from "@brag/contracts";
import { z } from "zod";
import { ANSWER_TIMEOUT_MS, InvalidOutputError, jsonSchema, parseOutput, refused, requestJson, statusError, withDeadline, type ProviderOptions } from "./http.ts";

const reply = z.object({ choices: z.array(z.object({ finish_reason: z.string().nullish(), message: z.object({ content: z.string().nullish() }) })).min(1) });
const models = z.object({ data: z.array(z.object({ id: z.string() })) });

/** DeepSeek, chat completions in JSON mode. It has no schema option, so the schema is part of the instructions. */
export function deepseekProvider(o: ProviderOptions): LlmProvider {
  const base = o.baseUrl ?? "https://api.deepseek.com", headers = { authorization: `Bearer ${o.apiKey}` };
  return {
    id: "deepseek", model: o.model,
    verify: (signal) => withDeadline(signal, 20_000, async (s) => {
      const list = models.safeParse(await requestJson(`${base}/models`, { method: "GET", headers }, s, o.retryDelayMs));
      if (!list.success || !list.data.data.some((m) => m.id === o.model)) throw statusError(404);
    }),
    generate: (r) => withDeadline(r.signal, o.timeoutMs ?? ANSWER_TIMEOUT_MS, async (s) => {
      const system = `${r.system}\n\nAnswer with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(jsonSchema(r.schema))}`;
      const body = reply.safeParse(await requestJson(`${base}/chat/completions`, { method: "POST", headers, body: {
        model: o.model, stream: false, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: r.input }],
      } }, s, o.retryDelayMs));
      if (!body.success) throw new InvalidOutputError(["The reply had an unexpected shape."]);
      const c = body.data.choices[0]!;
      if (c.finish_reason === "content_filter") throw refused();
      if (c.finish_reason === "length") throw new InvalidOutputError(["The answer was cut off. Make it shorter."]);
      return parseOutput(r.schema, c.message.content ?? "");
    }),
  };
}
