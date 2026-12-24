import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ElevenLabsProvider, voiceSettings, FEATURED_VOICES } from "../src/voice/elevenlabs.ts";
import { FixtureTtsProvider } from "../src/voice/fixture.ts";
import { createTtsProvider, ttsUnavailable } from "../src/voice/provider.ts";
import { children, hasMediaTools, run } from "../src/media/run.ts";
import { mediaUnavailable } from "../src/worker.ts";

type Reply = (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void;
let server: http.Server, base = "", reply: Reply = () => {};
const seen: { url: string; key: string | undefined; body: string }[] = [];
beforeAll(async () => {
  server = http.createServer(async (req, res) => { let b = ""; for await (const c of req) b += c; seen.push({ url: req.url!, key: req.headers["xi-api-key"] as string, body: b }); reply(req, b, res); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { seen.length = 0; });
const json = (status: number, body: unknown, headers = {}): Reply => (_q, _b, res) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
const make = (o = {}) => new ElevenLabsProvider({ apiKey: "test-key", model: "test-model", baseUrl: base, ...o });
const say = (p = make(), signal = new AbortController().signal) => p.synthesize({ text: "Hi you", voiceId: "a/b?c", signal });
const good = { audio_base64: Buffer.alloc(400, 7).toString("base64"), alignment: { characters: [..."Hi you"], character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5], character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6] } };

describe("ElevenLabs adapter", () => {
  it("sends the documented request and returns real word times", async () => {
    reply = json(200, good, { "character-cost": "12" });
    const r = await say();
    expect(seen[0]).toMatchObject({ url: "/v1/text-to-speech/a%2Fb%3Fc/with-timestamps?output_format=mp3_44100_128", key: "test-key" });
    expect(JSON.parse(seen[0]!.body)).toEqual({ text: "Hi you", model_id: "test-model", voice_settings: { stability: 0.4, similarity_boost: 0.8, speed: 1.1 } });
    expect(voiceSettings("eleven_multilingual_v2")).toMatchObject({ speed: 1.1, style: 0.35 });
    expect(r).toMatchObject({ mimeType: "audio/mpeg", characters: 6, estimatedCostUsd: null, config: { model: "test-model", outputFormat: "mp3_44100_128", billedCharacters: 12 } });
    expect(r.alignment?.words).toEqual([{ text: "Hi", startMs: 0, endMs: 200 }, { text: "you", startMs: 300, endMs: 600 }]);
    expect(JSON.stringify(r.config)).not.toContain("test-key");
    expect((await say(make({ usdPer1000: 0.1 }))).estimatedCostUsd).toBeCloseTo(0.0012);
  });
  it("gives no alignment when the provider gives none", async () => {
    reply = json(200, { ...good, alignment: null });
    expect((await say()).alignment).toBeNull();
  });
  it("lists every page of voices", async () => {
    reply = (q, b, res) => json(200, q.url!.includes("next_page_token=n2") ? { voices: [{ voice_id: "2", name: "B", preview_url: null }], has_more: false, next_page_token: null }
      : { voices: [{ voice_id: "1", name: "A", verified_languages: [{ language: "en" }], preview_url: "https://x.example/a.mp3" }], has_more: true, next_page_token: "n2" })(q, b, res);
    expect((await make().listVoices(new AbortController().signal)).slice(FEATURED_VOICES.length)).toEqual([{ id: "1", name: "A", language: "en", previewUrl: "https://x.example/a.mp3" }, { id: "2", name: "B", language: null, previewUrl: null }]);
  });
  it("offers the owner's narrators first, Hank as the default, without listing one twice", async () => {
    reply = json(200, { voices: [{ voice_id: "9", name: "Other" }, { voice_id: FEATURED_VOICES[1].id, name: "Mark - long library name", preview_url: "https://x.example/m.mp3" }], has_more: false });
    const list = await make().listVoices(new AbortController().signal);
    expect(list.map((v) => v.name)).toEqual(["Hank, deep and engaging narrator", "Mark", "Alexandra", "Other"]);
    expect(list[1]!.previewUrl).toBe("https://x.example/m.mp3");
  });
  it.each([
    [401, { detail: { status: "invalid_api_key", message: "Invalid API key test-key" } }, "tts_unauthorized", false],
    [402, { detail: { code: "insufficient_credits", message: "secret account detail" } }, "tts_quota", false],
    [401, { detail: { status: "quota_exceeded" } }, "tts_quota", false],
    [404, { detail: { code: "voice_not_found" } }, "tts_voice_unavailable", false],
    [400, { detail: { code: "unsupported_model" } }, "tts_model_unavailable", false],
    [422, { detail: [{ msg: "bad" }] }, "tts_rejected", false],
    [429, { detail: { code: "rate_limit_exceeded" } }, "tts_rate_limited", true],
    [429, { detail: { code: "daily_generation_limit_reached" } }, "tts_daily_limit", false],
    [503, "<html>", "tts_unavailable", true],
  ])("maps %i to %s", async (status, body, code, retryable) => {
    reply = json(status, body);
    const e = await say().catch((x) => x);
    expect(e).toMatchObject({ name: "JobError", code, retryable });
    expect(e.message).not.toMatch(/test-key|secret/);
  });
  it.each([["not json", "x{"], ["no audio", {}], ["tiny audio", { audio_base64: "AAAA" }]])("refuses a bad payload: %s", async (_n, body) => {
    reply = json(200, body);
    await expect(say()).rejects.toMatchObject({ code: "tts_bad_response" });
  });
  it("drops timings that don't match the text", async () => {
    reply = json(200, { ...good, alignment: { ...good.alignment, characters: [..."No you"] } });
    expect((await say()).alignment).toBeNull();
  });
  it("stops at once when canceled, times out, and never follows a redirect with the key", async () => {
    reply = () => {};
    const c = new AbortController(), why = new Error("canceled");
    const p = say(make(), c.signal);
    setTimeout(() => c.abort(why), 50);
    await expect(p).rejects.toBe(why);
    await expect(say(make({ timeoutMs: 60 }))).rejects.toMatchObject({ code: "tts_timeout", retryable: true });
    reply = (_q, _b, res) => { res.writeHead(302, { location: `${base}/elsewhere` }).end(); };
    seen.length = 0;
    await expect(say()).rejects.toMatchObject({ code: "tts_unreachable" });
    expect(seen).toHaveLength(1);
  });
});

describe("choosing a provider", () => {
  it("reports what is missing", () => {
    expect(ttsUnavailable({})).toBe("missing_tts_credentials"); expect(createTtsProvider({})).toBeNull();
    expect(ttsUnavailable({ ELEVENLABS_API_KEY: "k" })).toBe("model_not_configured");
    expect(createTtsProvider({ ELEVENLABS_API_KEY: "k", BRAG_TTS_MODEL: "m" })?.id).toBe("elevenlabs");
    expect(ttsUnavailable({ BRAG_FIXTURE_TTS: "1", NODE_ENV: "production" })).toBe("missing_tts_credentials");
  });
  it("refuses the fixture voice in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    try { expect(() => new FixtureTtsProvider()).toThrow(/production/); } finally { vi.unstubAllEnvs(); }
  });
  it("reports missing FFmpeg for everything that needs it", async () => {
    vi.stubEnv("PATH", "/nonexistent"); vi.stubEnv("BRAG_FIXTURE_TTS", "1");
    try { expect(await mediaUnavailable()).toEqual({ synthesize_voice: "ffmpeg_unavailable", preview_voice: "ffmpeg_unavailable", render_video: "ffmpeg_unavailable", process_recording: "ffmpeg_unavailable" }); }
    finally { vi.unstubAllEnvs(); }
    expect(await hasMediaTools()).toBe(true);
  });
});

describe("test narration", () => {
  it("makes real sound whose timings match where the sound is", async () => {
    const r = await new FixtureTtsProvider().synthesize({ text: "Open the list. Then stop.", voiceId: "fixture-beep-low", signal: AbortSignal.timeout(30_000) });
    const pcm = new Int16Array(r.audio.buffer.slice(44)), level = (from: number, to: number) => { const s = pcm.slice(from * 16, to * 16); return Math.sqrt(s.reduce((n, v) => n + v * v, 0) / Math.max(1, s.length)); };
    const w = r.alignment!.words;
    expect(w.map((x) => x.text)).toEqual(["Open", "the", "list.", "Then", "stop."]);
    for (const x of w) expect(level(x.startMs, x.endMs)).toBeGreaterThan(300);
    expect(level(w[2]!.endMs + 5, w[3]!.startMs - 5)).toBe(0);
  });
});

it("never uses a built-in speech synthesizer", () => {
  const src = new URL("../src/", import.meta.url).pathname;
  for (const f of readdirSync(src, { recursive: true, encoding: "utf8" }).filter((x) => x.endsWith(".ts"))) expect(readFileSync(src + f, "utf8"), f).not.toMatch(/flite|espeak|festival|pico2wave/i);
});

describe("media processes", () => {
  it("passes text as arguments, never through a shell, and hides worker keys", async () => {
    await expect(run("ffprobe", ["-v", "error", "x.mp4; touch /tmp/brag-pwned"], { signal: AbortSignal.timeout(5000) })).rejects.toThrow(/ffprobe exited/);
    expect(readdirSync(tmpdir())).not.toContain("brag-pwned");
  });
  it("refuses remote inputs", async () => {
    seen.length = 0;
    await expect(run("ffmpeg", ["-hide_banner", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", `${base}/x.mp4`, "-f", "null", "-"], { signal: AbortSignal.timeout(5000) })).rejects.toThrow(/whitelist|Invalid/i);
    expect(seen).toHaveLength(0);
  });
  it("kills the process on abort and on timeout", async () => {
    const c = new AbortController(), args = ["-hide_banner", "-nostdin", "-re", "-f", "lavfi", "-i", "testsrc=d=60", "-f", "null", "-"];
    const p = run("ffmpeg", args, { signal: c.signal });
    const pid = [...children][0]!.pid!;
    setTimeout(() => c.abort(new Error("stop")), 100);
    await expect(p).rejects.toThrow("stop");
    expect(children.size).toBe(0);
    await new Promise<void>((ok) => execFile("ps", ["-p", String(pid)], (e) => { expect(e).not.toBeNull(); ok(); }));
    await expect(run("ffmpeg", args, { signal: new AbortController().signal, timeoutMs: 100 })).rejects.toMatchObject({ code: "media_timeout" });
  });
});
