import { z } from "zod";
import type { LlmProvider } from "@brag/contracts";
import { InvalidOutputError, MAX_OUTPUT_TOKENS, modelMissing, parseOutput, plainSchema, requestJson, type ProviderOptions } from "./shared.ts";

const models = z.object({ data: z.array(z.object({ id: z.string(), aliases: z.array(z.string()).optional() })) });
const reply = z.object({ choices: z.array(z.object({ finish_reason: z.string().nullish(), message: z.object({ content: z.string().nullish() }) })).min(1) });

/** xAI and DeepSeek share a chat request format. They differ in how strictly they can follow a schema. */
function chatProvider(o: ProviderOptions, d: { id: "xai" | "deepseek"; base: string; schemaMode: boolean; limit: "max_tokens" | "max_completion_tokens" }): LlmProvider {
  const headers = { authorization: `Bearer ${o.apiKey}`, "content-type": "application/json" };
  return {
    id: d.id, model: o.model,
    async verify(signal) {
      const list = await requestJson(o, `${d.base}/models`, { headers, signal }, models);
      if (!list.data.some((m) => m.id === o.model || m.aliases?.includes(o.model))) throw modelMissing();
    },
    async generate({ schema, schemaName, system, input, signal }) {
      const json = plainSchema(schema);
      const r = await requestJson(o, `${d.base}/chat/completions`, { method: "POST", headers, signal, body: JSON.stringify({
        model: o.model, [d.limit]: MAX_OUTPUT_TOKENS, stream: false,
        messages: [{ role: "system", content: d.schemaMode ? system : `${system}\n\nAnswer with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(json)}` }, { role: "user", content: input }],
        response_format: d.schemaMode ? { type: "json_schema", json_schema: { name: schemaName, schema: json, strict: true } } : { type: "json_object" },
      }) }, reply);
      const choice = r.choices[0]!;
      if (choice.finish_reason === "length") throw new InvalidOutputError(["The answer was cut off. Write less."]);
      return parseOutput(schema, choice.message.content);
    },
  };
}
export const xaiProvider = (o: ProviderOptions) => chatProvider(o, { id: "xai", base: "https://api.x.ai/v1", schemaMode: true, limit: "max_completion_tokens" });
export const deepseekProvider = (o: ProviderOptions) => chatProvider(o, { id: "deepseek", base: "https://api.deepseek.com", schemaMode: false, limit: "max_tokens" });
