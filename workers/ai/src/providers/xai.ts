import type { LlmProvider } from "@brag/contracts";
import { z } from "zod";
import { ANSWER_TIMEOUT_MS, InvalidOutputError, jsonSchema, parseOutput, refused, requestJson, withDeadline, type ProviderOptions } from "./http.ts";

const reply = z.object({
  status: z.string().optional(),
  output: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).nullish() })),
});

/** Grok, Responses API with text.format json_schema. */
export function xaiProvider(o: ProviderOptions): LlmProvider {
  // docs.x.ai now redirects to docs.grok.com, whose examples use this host.
  const base = o.baseUrl ?? "https://api.grok.com/v1", headers = { authorization: `Bearer ${o.apiKey}` };
  return {
    id: "xai", model: o.model,
    verify: (signal) => withDeadline(signal, 20_000, async (s) => { await requestJson(`${base}/models/${encodeURIComponent(o.model)}`, { method: "GET", headers }, s, o.retryDelayMs); }),
    generate: (r) => withDeadline(r.signal, o.timeoutMs ?? ANSWER_TIMEOUT_MS, async (s) => {
      const body = reply.safeParse(await requestJson(`${base}/responses`, { method: "POST", headers, body: {
        // Responses are kept for 30 days unless this is off. Customers' page text shouldn't be.
        model: o.model, store: false, instructions: r.system, input: [{ role: "user", content: r.input }],
        text: { format: { type: "json_schema", name: r.schemaName, schema: jsonSchema(r.schema), strict: true } },
      } }, s, o.retryDelayMs));
      if (!body.success) throw new InvalidOutputError(["The reply had an unexpected shape."]);
      const parts = body.data.output.filter((x) => x.type === "message").flatMap((x) => x.content ?? []);
      if (parts.some((p) => p.type === "refusal")) throw refused();
      if (body.data.status === "incomplete") throw new InvalidOutputError(["The answer was cut off. Make it shorter."]);
      return parseOutput(r.schema, parts.filter((p) => p.type === "output_text").map((p) => p.text ?? "").join(""));
    }),
  };
}
