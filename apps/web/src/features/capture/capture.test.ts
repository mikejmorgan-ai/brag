import { describe, expect, it } from "vitest";
import type { SceneFraming } from "@brag/contracts";
import { checkFraming, focusAt, freeSpan, fromDrag, view } from "./framing.ts";
import { RECORDING } from "./limits.ts";
import { holdsWork, initial, reduce, type Event, type State } from "./machine.ts";
import { checkFile, clock, pickMime, recordingSupport, surfaceOf } from "./media.ts";
import { sceneState } from "./scene-state.ts";
import { UploadError, uploadRecording, type Patch, type UploadOptions } from "./upload.ts";

const go = (...events: Event[]) => events.reduce(reduce, initial as State);
const blob = (n = 10) => new Blob([new Uint8Array(n)]);
const shared: Event = { type: "shared", surface: "browser", isBrag: false };
const tick: Event = { type: "tick" };
const toRecording: Event[] = [{ type: "choose" }, shared, tick, tick, tick, { type: "started", at: 1000 }];
const finished = (at: number, b = blob()): Event => ({ type: "finished", at, blob: b, mime: "video/webm" });
const toReview: Event[] = [...toRecording, { type: "stop", by: "button" }, finished(9000)];

describe("recorder", () => {
  it("counts down, records and ends in a review", () => {
    expect(go({ type: "choose" }, shared)).toMatchObject({ phase: "countdown", left: 3 });
    expect(go({ type: "choose" }, shared, tick)).toMatchObject({ left: 2 });
    expect(go(...toRecording)).toMatchObject({ phase: "recording", startedAt: 1000, step: 0 });
    expect(go(...toReview)).toMatchObject({ phase: "review", uploaded: false, take: { source: "recorded", durationMs: 8000, stoppedBy: "button", surface: "browser" } });
  });
  it("asks before recording a whole screen, and refuses a Brag tab", () => {
    const screen: Event = { type: "shared", surface: "monitor", isBrag: false };
    expect(go({ type: "choose" }, screen).phase).toBe("confirm");
    expect(go({ type: "choose" }, screen, { type: "accept_screen" })).toMatchObject({ phase: "countdown", surface: "monitor" });
    expect(go({ type: "choose" }, screen, { type: "choose" }).phase).toBe("choosing");
    expect(go({ type: "choose" }, { type: "shared", surface: "browser", isBrag: true })).toMatchObject({ phase: "idle", problem: "brag_tab" });
  });
  it("handles denial, and sharing stopped at each point", () => {
    expect(go({ type: "choose" }, { type: "problem", problem: "denied" })).toMatchObject({ phase: "idle", problem: "denied" });
    expect(go({ type: "choose" }, shared, { type: "sharing_ended" })).toMatchObject({ phase: "idle", problem: "sharing_ended_early" });
    expect(go(...toRecording, { type: "sharing_ended" }, finished(5000))).toMatchObject({ phase: "review", take: { stoppedBy: "sharing_ended", durationMs: 4000 } });
    // Stopping the tracks ourselves also ends sharing. The first reason stands.
    expect(go(...toRecording, { type: "stop", by: "time_limit" }, { type: "sharing_ended" })).toMatchObject({ phase: "finishing", by: "time_limit" });
  });
  it("keeps the step inside the list", () => {
    const step = (by: 1 | -1): Event => ({ type: "step", by, count: 3 });
    expect(go(...toRecording, step(-1))).toMatchObject({ step: 0 });
    expect(go(...toRecording, step(1), step(1), step(1), step(1))).toMatchObject({ step: 2 });
  });
  it("won't offer a take that's too short, empty or too large", () => {
    const end = (e: Event) => go(...toRecording, { type: "stop", by: "button" }, e);
    expect(end(finished(1900))).toMatchObject({ problem: "too_short" });
    expect(end(finished(9000, new Blob([])))).toMatchObject({ problem: "empty" });
    const huge = { size: RECORDING.maxBytes + 1 } as Blob;
    expect(end(finished(9000, huge))).toMatchObject({ problem: "too_large" });
  });
  it("keeps the earlier take until a new one exists", () => {
    for (const events of [[{ type: "problem", problem: "denied" }], [shared, { type: "cancel" }], [shared, { type: "sharing_ended" }], [...toRecording.slice(1), { type: "stop", by: "button" }, finished(1200)]] as Event[][])
      expect(go(...toReview, { type: "choose" }, ...events)).toMatchObject({ phase: "review", take: { durationMs: 8000 } });
    expect(go(...toReview, ...toRecording, { type: "stop", by: "button" }, finished(4000))).toMatchObject({ phase: "review", take: { durationMs: 3000 } });
    expect(go(...toReview, { type: "problem", problem: "not_a_video" })).toMatchObject({ phase: "review", problem: "not_a_video" });
    expect(go(...toReview, { type: "discard" })).toEqual(initial);
  });
  it("a finished upload isn't repeated when only starting the check failed", () => {
    const s = go(...toReview, { type: "send" }, { type: "progress", bytes: 4 });
    expect(s).toMatchObject({ phase: "sending", bytes: 4 });
    expect(reduce(s, { type: "problem", problem: "denied" })).toBe(s);
    const failed = reduce(reduce(s, { type: "uploaded" }), { type: "send_failed", error: "No" });
    expect(failed).toMatchObject({ phase: "review", uploaded: true, error: "No" });
    expect(reduce(failed, { type: "send" })).toMatchObject({ uploaded: true, bytes: 10 });
    expect(reduce(reduce(failed, { type: "send" }), { type: "queued" })).toMatchObject({ phase: "idle", sent: true });
  });
  it("knows when leaving would lose something", () => {
    expect(holdsWork(initial)).toBe(false); expect(holdsWork(go({ type: "choose" }))).toBe(false);
    expect(holdsWork(go(...toRecording))).toBe(true); expect(holdsWork(go(...toReview))).toBe(true); expect(holdsWork(go(...toReview, { type: "choose" }))).toBe(true);
  });
});

describe("browser support and files", () => {
  it("picks a format, or says why it can't", () => {
    expect(pickMime(() => true)).toBe("video/webm;codecs=vp9"); expect(pickMime((t) => t.startsWith("video/mp4"))).toBe("video/mp4;codecs=avc1.640028"); expect(pickMime(() => false)).toBeNull();
    const w = { isSecureContext: true, navigator: { mediaDevices: { getDisplayMedia: () => {} } }, MediaRecorder: { isTypeSupported: () => true } };
    expect(recordingSupport(w)).toBe("ok"); expect(recordingSupport({ ...w, isSecureContext: false })).toBe("insecure");
    expect(recordingSupport({ ...w, navigator: {} })).toBe("no_capture"); expect(recordingSupport({ ...w, MediaRecorder: undefined })).toBe("no_recorder");
    expect(surfaceOf({ displaySurface: "monitor" })).toBe("monitor"); expect(surfaceOf({})).toBe("unknown"); expect(clock(65_400)).toBe("1:05");
  });
  it("trusts a file's contents, not its name", async () => {
    const f = (...parts: (string | Uint8Array<ArrayBuffer>)[]) => new Blob([...parts, new Uint8Array(20)]);
    expect(await checkFile(f(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])))).toEqual({ mime: "video/webm" });
    expect(await checkFile(f("\0\0\0\x20ftypisom"))).toEqual({ mime: "video/mp4" });
    expect(await checkFile(f("\0\0\0\x20ftypqt  "))).toEqual({ problem: "quicktime" });
    expect(await checkFile(f("just some notes"))).toEqual({ problem: "not_a_video" });
    expect(await checkFile(new Blob([]))).toEqual({ problem: "empty" });
    expect(await checkFile({ size: RECORDING.maxBytes + 1 } as Blob)).toEqual({ problem: "too_large" });
  });
});

describe("scene state", () => {
  const run = (over = {}) => ({ id: "r", job_id: "j", capture_hash: "h", outcome: "passed", finished_at: "2026-01-01", video_artifact_id: "a", ...over });
  const job = (status: "queued" | "failed" | "completed" | "canceled" | "blocked", created_at = "2026-01-02") => ({ id: "j", status, created_at });
  it("comes from saved rows", () => {
    expect(sceneState("h", [], [])).toBe("none"); expect(sceneState("h", [], [job("canceled")])).toBe("none");
    expect(sceneState("h", [run()], [job("queued")])).toBe("processing"); expect(sceneState("h", [run()], [job("completed")])).toBe("current");
    expect(sceneState("new", [run()], [job("completed")])).toBe("stale"); expect(sceneState("h", [run({ outcome: "failed" })], [job("failed")])).toBe("failed");
    // A failed retake doesn't take away a good one.
    expect(sceneState("h", [run()], [job("failed")])).toBe("current"); expect(sceneState("h", [], [job("blocked")])).toBe("failed");
    expect(sceneState("h", [run({ video_artifact_id: null })], [])).toBe("none");
  });
});

describe("framing", () => {
  const f = (over: Partial<SceneFraming> = {}): SceneFraming => ({ trimStartMs: 0, trimEndMs: null, focus: [], ...over });
  const area = (startMs: number, endMs: number) => ({ startMs, endMs, x: 0, y: 0, width: 0.5, height: 0.5, highlight: false });
  it("drags become areas that fit the contract", () => {
    expect(fromDrag({ x: 0.9, y: 0.8 }, { x: 0.4, y: 0.2 })).toEqual({ x: 0.4, y: 0.2, width: 0.5, height: 0.6 });
    expect(fromDrag({ x: 0.99, y: 0.99 }, { x: 1, y: 1 })).toEqual({ x: 0.8, y: 0.8, width: 0.2, height: 0.2 });
  });
  it("finds problems before saving", () => {
    expect(checkFraming(f({ focus: [area(0, 1000), area(1000, 2000)] }), 5000)).toEqual([]);
    expect(checkFraming(f({ focus: [area(0, 1500), area(1000, 2000)] }), 5000).map((p) => p.area)).toEqual([0, 1]);
    expect(checkFraming(f({ trimStartMs: 4500 }), 5000)[0]!.message).toMatch(/one second/); expect(checkFraming(f({ trimEndMs: 6000 }), 5000)).toHaveLength(1);
    expect(checkFraming(f({ focus: [{ ...area(0, 1000), x: 0.8 }] }), 5000)[0]!.message).toMatch(/inside the picture/);
    expect(checkFraming(f({ trimStartMs: NaN }), 5000)).toHaveLength(1); expect(checkFraming(f({ focus: [area(NaN, 1000)] }), 5000).length).toBeGreaterThan(0);
  });
  it("offers free time only, and shows the right part of the picture", () => {
    const x = f({ focus: [area(2000, 4000)] });
    expect(freeSpan(x, 500, 9000)).toEqual({ startMs: 500, endMs: 2000 }); expect(freeSpan(x, 3000, 9000)).toBeNull(); expect(freeSpan(x, 8000, 9000)).toEqual({ startMs: 8000, endMs: 9000 }); expect(freeSpan(x, 8900, 9000)).toBeNull();
    expect(focusAt(x, 1999)).toBeNull(); expect(focusAt(x, 2000)).toBe(x.focus[0]);
    expect(view(null)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(view({ x: 0.5, y: 0, width: 0.5, height: 0.25 })).toEqual({ scale: 2, x: 0.5, y: 0 });
  });
});

describe("upload", () => {
  const CHUNK = 6 * 1024 * 1024, ok = (offset: number) => ({ status: 204, offset });
  function setup(size: number, patch: Patch, replies: Record<string, () => Response> = {}) {
    const calls: string[] = [], sent: number[] = [];
    const options: UploadOptions = { baseUrl: "http://s", apiKey: "k", token: async () => "t", bucket: "recordings", path: "w/p/x.webm", blob: blob(size), mime: "video/webm", signal: new AbortController().signal,
      onBytes: (n) => sent.push(n), session: {}, patch, wait: async () => { calls.push("wait"); },
      fetch: (async (url: string, init: RequestInit) => { calls.push(`${init.method} ${url}`); return replies[init.method!]?.() ?? new Response(null, { status: 201, headers: { location: "http://elsewhere.example/upload/resumable/abc" } }); }) as typeof fetch };
    return { options, calls, sent };
  }
  it("sends parts to our own address and reports real bytes", async () => {
    const urls: string[] = [];
    const { options, sent } = setup(CHUNK + 100, async (url, h, body, _s, onBytes) => { urls.push(`${url} ${h["upload-offset"]}`); onBytes(body.size); return ok(Number(h["upload-offset"]) + body.size); });
    await uploadRecording(options);
    expect(urls).toEqual(["http://s/storage/v1/upload/resumable/abc 0", `http://s/storage/v1/upload/resumable/abc ${CHUNK}`]);
    expect(sent).toEqual([0, CHUNK, CHUNK, CHUNK + 100, CHUNK + 100]);
  });
  it("continues from what the server has after a dropped connection", async () => {
    let n = 0;
    const { options, calls } = setup(CHUNK * 2, async (_u, h, body) => { if (++n === 2) throw new UploadError("dropped", true); return ok(Number(h["upload-offset"]) + body.size); }, { HEAD: () => new Response(null, { status: 200, headers: { "upload-offset": String(CHUNK) } }) });
    await uploadRecording(options);
    expect(n).toBe(3); expect(calls).toEqual(["POST http://s/storage/v1/upload/resumable", "wait", "HEAD http://s/storage/v1/upload/resumable/abc"]);
  });
  it("gives up after five tries, and at once when it isn't allowed", async () => {
    const a = setup(10, async () => { throw new UploadError("dropped", true); }, { HEAD: () => new Response(null, { status: 200, headers: { "upload-offset": "0" } }) });
    await expect(uploadRecording(a.options)).rejects.toThrow(/keeps failing/); expect(a.calls.filter((c) => c === "wait")).toHaveLength(4);
    const b = setup(10, async () => ok(10), { POST: () => new Response(null, { status: 403 }) });
    await expect(uploadRecording(b.options)).rejects.toThrow(/permission/); expect(b.calls).toHaveLength(1);
  });
  it("treats its own finished file as done", async () => {
    const { options, sent } = setup(10, async () => { throw new Error("unexpected"); }, { POST: () => new Response(null, { status: 409 }) });
    await uploadRecording(options); expect(sent).toEqual([10]);
  });
  it("stops when canceled", async () => {
    const stop = new AbortController(), { options, calls } = setup(10, async () => { stop.abort(new Error("canceled")); throw new Error("x"); });
    await expect(uploadRecording({ ...options, signal: stop.signal })).rejects.toThrow("canceled"); expect(calls).not.toContain("wait");
  });
});
