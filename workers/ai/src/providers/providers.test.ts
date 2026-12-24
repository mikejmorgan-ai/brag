import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { WORKER_KINDS } from "@brag/contracts";
import { availability } from "../availability.ts";
import { generateChecked } from "../generate.ts";
import { FixtureProvider } from "./fixture.ts";
import { providerFromEnv } from "./index.ts";
import { InvalidOutputError, plainSchema } from "./shared.ts";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const schema = z.object({ title: z.string().min(3).max(20), n: z.number().int().nullable() });
const signal = new AbortController().signal;
const ask = { schema, schemaName: "thing", system: "RULES", input: "DATA", signal };
const KEYS = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", xai: "XAI_API_KEY", deepseek: "DEEPSEEK_API_KEY" } as const;
type Id = keyof typeof KEYS;
const MODELS: Record<Id, unknown> = { anthropic: { data: [{ id: "model-x", type: "model" }], has_more: false, first_id: null, last_id: null }, gemini: { models: [{ name: "models/model-x", supportedGenerationMethods: ["generateContent"] }] }, xai: { data: [{ id: "model-1", aliases: ["model-x"] }] }, deepseek: { data: [{ id: "model-x" }] } };
const answer: Record<Id, (t: string) => unknown> = {
  anthropic: (text) => ({ id: "m", type: "message", role: "assistant", model: "model-x", content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }),
  gemini: (text) => ({ candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text }] } }] }),
  xai: (content) => ({ choices: [{ finish_reason: "stop", message: { content } }] }), deepseek: (content) => ({ choices: [{ finish_reason: "stop", message: { content } }] }),
};
interface Call { url: string; headers: Headers; body: Record<string, unknown> | null }
function make(id: Id, reply: (url: string) => { status?: number; body: unknown }, model = "model-x") {
  const calls: Call[] = [];
  const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(u), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null });
    const r = reply(String(u)); return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json", "retry-after-ms": "1" } });
  }) as typeof fetch;
  return { calls, p: providerFromEnv({ BRAG_LLM_PROVIDER: id, BRAG_LLM_MODEL: model, [KEYS[id]]: "key-secret-1" }, f) };
}

describe.each(Object.keys(KEYS) as Id[])("%s", (id) => {
  it("confirms the model in the provider's own list", async () => {
    await expect(make(id, () => ({ body: MODELS[id] })).p.verify(signal)).resolves.toBeUndefined();
    await expect(make(id, () => ({ body: MODELS[id] }), "model-gone").p.verify(signal)).rejects.toMatchObject({ code: "model_not_configured" });
    await expect(make(id, () => ({ status: 401, body: {} })).p.verify(signal)).rejects.toMatchObject({ code: "missing_llm_credentials" });
  });
  it("keeps rules and data apart, sends a schema, and validates the answer", async () => {
    const { p, calls } = make(id, () => ({ body: answer[id](`{"title":"Good","n":null}`) }));
    expect(await p.generate(ask)).toEqual({ title: "Good", n: null });
    const { url, headers, body } = calls[0]!, sent = JSON.stringify(body);
    expect(url).toMatch(/^https:\/\//); expect(url).not.toContain("secret"); expect([...headers.values()].join()).toContain("key-secret-1");
    expect(id === "gemini" ? url : sent).toContain("model-x"); expect(sent).toMatch(/additionalProperties|json_schema/);
    const system = id === "anthropic" ? body!.system : id === "gemini" ? body!.systemInstruction : (body!.messages as { content: string }[])[0]!.content;
    expect(JSON.stringify(system)).toContain("RULES"); expect(JSON.stringify(system)).not.toContain("DATA");
    for (const bad of [`{"title":"x","n":1}`, `{"title":"Good"}`, "not json", " "]) await expect(make(id, () => ({ body: answer[id](bad) })).p.generate(ask)).rejects.toBeInstanceOf(InvalidOutputError);
  });
  it("turns provider errors into plain ones without their text", async () => {
    await expect(make(id, () => ({ status: 429, body: { error: { message: "key-secret-1" } } })).p.generate(ask)).rejects.toMatchObject({ code: "provider_busy", retryable: true, message: expect.not.stringContaining("secret") as unknown });
    await expect(make(id, () => ({ status: 404, body: {} })).p.generate(ask)).rejects.toMatchObject({ code: "model_not_configured" });
    await expect(make(id, () => ({ status: 400, body: {} })).p.generate(ask)).rejects.toMatchObject({ code: "provider_refused", retryable: false });
  });
});

describe("choosing a provider", () => {
  const code = (env: Record<string, string>) => { try { providerFromEnv(env); return null; } catch (e) { return (e as { code: string }).code; } };
  it("needs a provider, its own key and a model, and has no defaults", () => {
    expect(code({})).toBe("missing_llm_credentials"); expect(code({ BRAG_LLM_PROVIDER: "anthropic", GEMINI_API_KEY: "k", BRAG_LLM_MODEL: "m" })).toBe("missing_llm_credentials");
    expect(code({ BRAG_LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" })).toBe("model_not_configured"); expect(code({ BRAG_LLM_PROVIDER: "openai", BRAG_LLM_MODEL: "m" })).toBe("missing_llm_credentials");
  });
  it("can never choose the fixture, and the fixture refuses production", () => {
    for (const id of ["fixture", "constructor", "__proto__"]) expect(code({ BRAG_LLM_PROVIDER: id, BRAG_LLM_MODEL: "fixture", ANTHROPIC_API_KEY: "k" })).toBe("missing_llm_credentials");
    vi.stubEnv("NODE_ENV", "production"); expect(() => new FixtureProvider(() => ({}))).toThrow("tests only");
  });
  it("reports why every AI step is unavailable, and doesn't ask the provider each time", async () => {
    const all = (c: string) => Object.fromEntries(WORKER_KINDS.ai.map((k) => [k, c]));
    expect(await availability(() => providerFromEnv({}), WORKER_KINDS.ai)()).toEqual(all("missing_llm_credentials"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    let now = 0, status = 200; const { p, calls } = make("xai", () => ({ status, body: MODELS.xai })), hook = availability(() => p, WORKER_KINDS.ai, () => now);
    expect(await hook()).toEqual({}); expect(await hook()).toEqual({}); expect(calls).toHaveLength(1);
    now = 11 * 60_000; status = 503; expect(await hook()).toEqual({}); // An outage isn't a missing key.
    now += 2 * 60_000; status = 401; expect(await hook()).toEqual(all("missing_llm_credentials"));
  });
});

describe("checked answers", () => {
  const judge = (a: z.infer<typeof schema>) => ({ value: a.title, errors: a.title === "Wrong" ? ["fix the title"] : [], notes: a.title === "Bland" ? ["be specific"] : [] });
  const run = async (list: unknown[]) => { const p = new FixtureProvider((_, n) => list[n - 1]); return { r: await generateChecked(p, ask, judge).catch((e: { code: string }) => e.code), p }; };
  const t = (title: string) => ({ title, n: 1 });
  it("asks once more with the corrections, then fails", async () => {
    const good = await run([t("Wrong"), t("Right")]); expect(good.r).toEqual({ value: "Right", notes: [] });
    expect(good.p.requests[1]!.input).toContain("fix the title"); expect(good.p.requests[1]!.system).toBe("RULES");
    const bad = await run(["nope", t("Wrong"), t("Right")]); expect(bad.r).toBe("ai_answer_unusable"); expect(bad.p.requests).toHaveLength(2);
  });
  it("keeps a usable answer when a second try for style is worse", async () => { expect((await run([t("Bland"), "nope"])).r).toEqual({ value: "Bland", notes: ["be specific"] }); });
});
it("drops only schema limits, not fields that share their names", () => {
  expect(plainSchema(z.object({ pattern: z.string().max(5), format: z.array(z.string()).max(2) }))).toEqual({ type: "object", properties: { pattern: { type: "string" }, format: { type: "array", items: { type: "string" } } }, required: ["pattern", "format"], additionalProperties: false });
});
