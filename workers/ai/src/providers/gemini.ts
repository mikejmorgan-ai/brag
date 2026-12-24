import { z } from "zod";
import type { LlmProvider } from "@brag/contracts";
import { MAX_OUTPUT_TOKENS, modelMissing, parseOutput, plainSchema, requestJson, type ProviderOptions } from "./shared.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const models = z.object({ models: z.array(z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()).optional() })).default([]), nextPageToken: z.string().optional() });
const reply = z.object({ candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).default([]) }).optional() })).default([]) });

export function geminiProvider(o: ProviderOptions): LlmProvider {
  const name = o.model.replace(/^models\//, "");
  // In a header, never in the address, where it could end up in logs.
  const headers = { "x-goog-api-key": o.apiKey, "content-type": "application/json" };
  return {
    id: "gemini", model: name,
    async verify(signal) {
      let token: string | undefined;
      do {
        const page = await requestJson(o, `${BASE}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`, { headers, signal }, models);
        const m = page.models.find((x) => x.name === `models/${name}`);
        if (m && (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))) return;
        token = page.nextPageToken || undefined;
      } while (token);
      throw modelMissing();
    },
    async generate({ schema, system, input, signal }) {
      const r = await requestJson(o, `${BASE}/models/${encodeURIComponent(name)}:generateContent`, { method: "POST", headers, signal, body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: input }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: plainSchema(schema), maxOutputTokens: MAX_OUTPUT_TOKENS },
      }) }, reply);
      return parseOutput(schema, r.candidates[0]?.content?.parts.filter((p) => !p.thought).map((p) => p.text ?? "").join(""));
    },
  };
}
