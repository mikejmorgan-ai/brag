import type { LlmProvider } from "@brag/contracts";
import { z } from "zod";
import { ANSWER_TIMEOUT_MS, InvalidOutputError, jsonSchema, parseOutput, refused, requestJson, withDeadline, type ProviderOptions } from "./http.ts";

const reply = z.object({
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  candidates: z.array(z.object({ finishReason: z.string().optional(), content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional() }).optional() })).optional(),
});
const DECLINED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "ESCALATION"]);
/** Length limits are ignored by Gemini, and nested array or number limits can make it reject the whole schema. */
const DROP = ["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "pattern"];

/** Gemini, generateContent with generationConfig.responseFormat.text.schema. */
export function geminiProvider(o: ProviderOptions): LlmProvider {
  const url = `${o.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"}/models/${encodeURIComponent(o.model.replace(/^models\//, ""))}`;
  const headers = { "x-goog-api-key": o.apiKey };
  return {
    id: "gemini", model: o.model,
    verify: (signal) => withDeadline(signal, 20_000, async (s) => { await requestJson(url, { method: "GET", headers }, s, o.retryDelayMs); }),
    generate: (r) => withDeadline(r.signal, o.timeoutMs ?? ANSWER_TIMEOUT_MS, async (s) => {
      const body = reply.safeParse(await requestJson(`${url}:generateContent`, { method: "POST", headers, body: {
        systemInstruction: { parts: [{ text: r.system }] }, contents: [{ role: "user", parts: [{ text: r.input }] }],
        generationConfig: { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: jsonSchema(r.schema, DROP) } } },
      } }, s, o.retryDelayMs));
      if (!body.success) throw new InvalidOutputError(["The reply had an unexpected shape."]);
      const c = body.data.candidates?.[0];
      if (body.data.promptFeedback?.blockReason || (c?.finishReason && DECLINED.has(c.finishReason))) throw refused();
      if (c?.finishReason === "MAX_TOKENS") throw new InvalidOutputError(["The answer was cut off. Make it shorter."]);
      return parseOutput(r.schema, (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join(""));
    }),
  };
}
