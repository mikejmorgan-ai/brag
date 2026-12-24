import http from "node:http";
import type { AddressInfo } from "node:net";
import { BlockedError, JobError, type LlmProvider } from "@brag/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { anthropicProvider } from "../src/providers/anthropic.ts";
import { deepseekProvider } from "../src/providers/deepseek.ts";
import { fixtureProvider } from "../src/providers/fixture.ts";
import { geminiProvider } from "../src/providers/gemini.ts";
import { InvalidOutputError, type ProviderOptions } from "../src/providers/http.ts";
import { createProvider, providerProblem } from "../src/providers/index.ts";
import { xaiProvider } from "../src/providers/xai.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each provider has its own request shape
interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; body: any }
type Reply = { status?: number; headers?: Record<string, string>; body?: string; hang?: boolean };
const servers: http.Server[] = [];
async function mock(...replies: Reply[]) {
  const seen: Seen[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    seen.push({ method: req.method!, url: req.url!, headers: req.headers, body: raw ? JSON.parse(raw) : null });
    const r = replies[Math.min(seen.length, replies.length) - 1]!;
    if (r.hang) return;
    res.writeHead(r.status ?? 200, { "content-type": "application/json", ...r.headers }).end(r.body ?? "{}");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  servers.push(server);
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
afterEach(() => { for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); } });

const schema = z.object({ title: z.string().max(20), count: z.number().int().max(5) });
const KEY = "test-key-never-real", good = '{"title":"Hello","count":2}';
const ask = (signal = new AbortController().signal) => ({ schema, schemaName: "thing", system: "SYSTEM RULES", input: "THE INPUT", signal });

const sse = (text: string, stop: string): Reply => ({ headers: { "content-type": "text/event-stream" }, body: [
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m-1", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } },
  { type: "message_stop" },
].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("") });
const gemini = (text: string, finishReason = "STOP"): Reply => ({ body: JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text: "thinking", thought: true }, { text }] } }] }) });
const xai = (text: string, status = "completed", type = "output_text"): Reply => ({ body: JSON.stringify({ status, output: [{ type: "reasoning" }, { type: "message", content: [{ type, text }] }] }) });
const deepseek = (content: string | null, finish_reason = "stop"): Reply => ({ body: `\n\n${JSON.stringify({ choices: [{ finish_reason, message: { content } }] })}` });

interface Case { make: (o: ProviderOptions) => LlmProvider; ok: (text: string) => Reply; cut: Reply; refused: Reply; path: string; system: (s: Seen) => unknown; input: (s: Seen) => unknown; key: (s: Seen) => unknown; verify: Reply; verifyPath: string }
const cases: Record<string, Case> = {
  anthropic: { make: anthropicProvider, ok: (t) => sse(t, "end_turn"), cut: sse('{"title":"He', "max_tokens"), refused: sse("", "refusal"), path: "/v1/messages",
    system: (s) => s.body.system, input: (s) => s.body.messages[0].content, key: (s) => s.headers.authorization?.replace("Bearer ", ""), verify: { body: '{"id":"m-1","type":"model"}' }, verifyPath: "/v1/models/m-1" },
  gemini: { make: geminiProvider, ok: gemini, cut: gemini('{"title":"He', "MAX_TOKENS"), refused: { body: '{"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}' }, path: "/models/m-1:generateContent",
    system: (s) => s.body.systemInstruction.parts[0].text, input: (s) => s.body.contents[0].parts[0].text, key: (s) => s.headers["x-goog-api-key"], verify: {}, verifyPath: "/models/m-1" },
  xai: { make: xaiProvider, ok: xai, cut: xai('{"title":"He', "incomplete"), refused: xai("", "completed", "refusal"), path: "/responses",
    system: (s) => s.body.instructions, input: (s) => s.body.input[0].content, key: (s) => s.headers.authorization?.replace("Bearer ", ""), verify: {}, verifyPath: "/models/m-1" },
  deepseek: { make: deepseekProvider, ok: deepseek, cut: deepseek('{"title":"He', "length"), refused: deepseek("", "content_filter"), path: "/chat/completions",
    system: (s) => s.body.messages[0].content.slice(0, 12), input: (s) => s.body.messages[1].content, key: (s) => s.headers.authorization?.replace("Bearer ", ""), verify: { body: '{"data":[{"id":"m-1"}]}' }, verifyPath: "/models" },
};
const code = async (p: Promise<unknown>) => { try { await p; return "resolved"; } catch (e) { return e instanceof JobError ? `${e.code}:${e.retryable}` : e instanceof Error ? e.name : "?"; } };

describe.each(Object.entries(cases))("%s adapter", (id, c) => {
  const make = (baseUrl: string, more: Partial<ProviderOptions> = {}) => c.make({ apiKey: KEY, model: "m-1", baseUrl, retryDelayMs: 5, ...more });

  it("sends rules and data separately and returns checked data", async () => {
    const m = await mock(c.ok(good)), p = make(m.url);
    expect(await p.generate(ask())).toEqual({ title: "Hello", count: 2 });
    expect([p.id, p.model]).toEqual([id, "m-1"]);
    const s = m.seen[0]!;
    expect([s.method, s.url.split("?")[0]]).toEqual(["POST", c.path]);
    expect(c.system(s)).toBe("SYSTEM RULES".slice(0, 12)); expect(c.input(s)).toBe("THE INPUT"); expect(c.key(s)).toBe(KEY);
  });
  it("treats bad JSON, the wrong shape, an empty answer and a cut-off answer as unusable output", async () => {
    for (const r of [c.ok("not json"), c.ok('{"title":"Hello"}'), c.ok('{"title":"Hello","count":99}'), c.ok("   "), c.cut])
      await expect(make((await mock(r)).url).generate(ask())).rejects.toBeInstanceOf(InvalidOutputError);
  });
  it("says when the provider declines", async () => { expect(await code(make((await mock(c.refused)).url).generate(ask()))).toBe("provider_refused:false"); });
  it("waits and tries again when rate limited, then gives up as retryable", async () => {
    const limited: Reply = { status: 429, headers: { "retry-after-ms": "5" }, body: '{"error":{"message":"slow down"}}' };
    const once = await mock(limited, c.ok(good));
    expect(await make(once.url).generate(ask())).toEqual({ title: "Hello", count: 2 });
    const always = await mock(limited);
    expect(await code(make(always.url).generate(ask()))).toBe("rate_limited:true");
    expect(always.seen).toHaveLength(3);
  });
  it("reports a rejected key without repeating it or the provider's text", async () => {
    const m = await mock({ status: 401, body: `{"error":{"message":"bad key ${KEY}"}}` });
    const e = await make(m.url).generate(ask()).catch((x: unknown) => x) as JobError;
    expect([e.code, e.retryable]).toEqual(["provider_auth", false]); expect(e.message).not.toContain(KEY);
    expect(m.seen).toHaveLength(1);
  });
  it("reports a missing model and an outage", async () => {
    expect(await code(make((await mock({ status: 404 })).url).generate(ask()))).toBe("model_not_found:false");
    expect(await code(make((await mock({ status: 500, headers: { "retry-after-ms": "5" } })).url).generate(ask()))).toBe("provider_unavailable:true");
    expect(await code(make("http://127.0.0.1:1").generate(ask()))).toBe("provider_unavailable:true");
  });
  it("times out, and passes on cancellation", async () => {
    const m = await mock({ hang: true });
    expect(await code(make(m.url, { timeoutMs: 120 }).generate(ask()))).toBe("provider_timeout:true");
    const stop = new AbortController(), reason = new Error("canceled");
    setTimeout(() => stop.abort(reason), 80);
    await expect(make(m.url).generate(ask(stop.signal))).rejects.toBe(reason);
  });
  it("checks the key and the model", async () => {
    const m = await mock(c.verify);
    await make(m.url).verify(new AbortController().signal);
    expect([m.seen[0]!.method, m.seen[0]!.url.split("?")[0]]).toEqual(["GET", c.verifyPath]);
    expect(await code(make((await mock({ status: 401 })).url).verify(new AbortController().signal))).toBe("provider_auth:false");
  });
});

describe("provider details", () => {
  it("asks each provider for structured output its own way", async () => {
    const body = async (c: Case) => { const m = await mock(c.ok(good)); await c.make({ apiKey: KEY, model: "m-1", baseUrl: m.url }).generate(ask()); return m.seen[0]!.body; };
    const a = await body(cases.anthropic!); expect(a.output_config.format).toMatchObject({ type: "json_schema", schema: { type: "object" } });
    const g = await body(cases.gemini!); expect(g.generationConfig.responseFormat.text.mimeType).toBe("APPLICATION_JSON");
    expect(JSON.stringify(g)).not.toMatch(/maxLength|maximum/); expect(g.generationConfig.responseFormat.text.schema.properties.title).toEqual({ type: "string" });
    const x = await body(cases.xai!); expect(x.store).toBe(false); expect(x.text.format).toMatchObject({ type: "json_schema", name: "thing", strict: true });
    const d = await body(cases.deepseek!); expect(d.response_format).toEqual({ type: "json_object" }); expect(d.messages[0].content).toMatch(/JSON Schema:\n\{.*"maxLength":20/);
  });
  it("recognizes Gemini's bad-key reply and DeepSeek's empty balance", async () => {
    expect(await code(geminiProvider({ apiKey: KEY, model: "m", baseUrl: (await mock({ status: 400, body: '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}' })).url }).generate(ask()))).toBe("provider_auth:false");
    expect(await code(deepseekProvider({ apiKey: KEY, model: "m", baseUrl: (await mock({ status: 402 })).url }).generate(ask()))).toBe("provider_quota:false");
    expect(await code(deepseekProvider({ apiKey: KEY, model: "m", baseUrl: (await mock({ body: '{"data":[{"id":"other"}]}' })).url }).verify(new AbortController().signal))).toBe("model_not_found:false");
  });
  it("never follows a redirect with the key", async () => {
    const other = await mock({}), m = await mock({ status: 302, headers: { location: other.url } });
    for (const c of Object.values(cases)) expect(await code(c.make({ apiKey: KEY, model: "m", baseUrl: m.url, retryDelayMs: 5 }).generate(ask()))).toBe("provider_unavailable:true");
    expect(other.seen).toHaveLength(0);
  });
});

describe("configuration", () => {
  it("names what's missing and never guesses", () => {
    expect(providerProblem({})).toBe("missing_llm_credentials");
    expect(providerProblem({ ANTHROPIC_API_KEY: "k", BRAG_LLM_MODEL: "m" })).toBe("missing_llm_credentials");
    expect(providerProblem({ BRAG_LLM_PROVIDER: "constructor", BRAG_LLM_MODEL: "m" })).toBe("missing_llm_credentials");
    expect(providerProblem({ BRAG_LLM_PROVIDER: "gemini", ANTHROPIC_API_KEY: "k", BRAG_LLM_MODEL: "m" })).toBe("missing_llm_credentials");
    expect(providerProblem({ BRAG_LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k", BRAG_LLM_MODEL: " " })).toBe("model_not_configured");
    for (const [id, key] of [["anthropic", "ANTHROPIC_API_KEY"], ["gemini", "GEMINI_API_KEY"], ["xai", "XAI_API_KEY"], ["deepseek", "DEEPSEEK_API_KEY"]] as const)
      expect(createProvider({ BRAG_LLM_PROVIDER: id, [key]: "k", BRAG_LLM_MODEL: "m" })).toMatchObject({ id, model: "m" });
  });
  it("refuses the fixture in production", () => {
    expect(createProvider({ BRAG_LLM_PROVIDER: "fixture", NODE_ENV: "test" }).id).toBe("fixture");
    expect(providerProblem({ BRAG_LLM_PROVIDER: "fixture", NODE_ENV: "production" })).toBe("missing_llm_credentials");
    expect(() => fixtureProvider({ NODE_ENV: "production" })).toThrow(BlockedError);
  });
});
