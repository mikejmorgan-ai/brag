"use client";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { startJob } from "@/app/actions";
import { supabaseConfig } from "@/lib/config";
import { RECORDING } from "./limits.ts";
import { initial, reduce, type StopReason, type Take } from "./machine.ts";
import { baseMime, checkFile, pickMime, surfaceOf, VIDEO_BITS_PER_SECOND } from "./media.ts";
import { UploadError, uploadRecording } from "./upload.ts";

/** Newer capture APIs that TypeScript doesn't know yet. All are optional at run time. */
type CaptureTrack = MediaStreamTrack & { getCaptureHandle?: () => { handle?: string } | null };
type CaptureDevices = MediaDevices & { setCaptureHandleConfig?: (c: { handle: string; permittedOrigins: string[] }) => void };
interface Controller { setFocusBehavior(b: "focus-captured-surface" | "no-focus-change"): void }
const HANDLE = "brag";

/** Browsers send no new picture while nothing moves on screen. Watching the track asks for one, so the take ends when the founder stopped. */
async function lastFrame(stream: MediaStream) {
  const v = document.createElement("video");
  v.muted = true; v.srcObject = new MediaStream(stream.getVideoTracks());
  await Promise.race([v.play().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
  await new Promise((r) => setTimeout(r, 120));
  v.srcObject = null;
}

export interface Target { projectId: string; workspaceId: string; versionId: string; sceneKey: string; onQueued: () => void }
export function useRecorder({ projectId, workspaceId, versionId, sceneKey, onQueued }: Target) {
  const [state, dispatch] = useReducer(reduce, initial);
  const stream = useRef<MediaStream | null>(null), recorder = useRef<MediaRecorder | null>(null), upload = useRef<AbortController | null>(null);
  /** One storage path, resumable session and job key per take, so trying again never makes duplicates. */
  const delivery = useRef<{ take: Take; path: string; jobKey: string; session: { id?: string } } | null>(null);

  const release = useCallback(() => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; }, []);
  useEffect(() => {
    // Lets this page recognize itself, or another Brag tab, if it's picked by mistake.
    try { (navigator.mediaDevices as CaptureDevices | undefined)?.setCaptureHandleConfig?.({ handle: HANDLE, permittedOrigins: [location.origin] }); } catch { /* Not allowed inside a frame. */ }
    return () => { if (recorder.current?.state === "recording") recorder.current.stop(); release(); upload.current?.abort(new Error("closed")); };
  }, [release]);

  const stop = useCallback(async (by: StopReason) => {
    dispatch({ type: "stop", by });
    const r = recorder.current;
    const running = () => r?.state === "recording";
    if (running() && stream.current && by === "button") await lastFrame(stream.current);
    if (running()) r?.stop();
  }, []);

  /** `cuesOpen`: go straight to their app when the floating cues travel along; otherwise stay where the cues are. */
  const choose = useCallback(async (cuesOpen: boolean) => {
    release();
    dispatch({ type: "choose" });
    let s: MediaStream;
    try {
      const Capture = (window as unknown as { CaptureController?: new () => Controller }).CaptureController, controller = Capture && new Capture();
      controller?.setFocusBehavior(cuesOpen ? "focus-captured-surface" : "no-focus-change");
      s = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "browser", frameRate: { ideal: 30, max: 30 }, width: { max: 3840 }, height: { max: 2160 } },
        audio: false, systemAudio: "exclude", selfBrowserSurface: "exclude", surfaceSwitching: "exclude", monitorTypeSurfaces: "include", ...(controller && { controller }),
      } as DisplayMediaStreamOptions);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      return dispatch({ type: "problem", problem: name === "NotAllowedError" || name === "AbortError" ? "denied" : "picker_failed" });
    }
    // Belt and braces: no browser should return sound here, and none may be recorded.
    s.getAudioTracks().forEach((t) => { t.stop(); s.removeTrack(t); });
    const track = s.getVideoTracks()[0] as CaptureTrack | undefined;
    if (!track) return dispatch({ type: "problem", problem: "picker_failed" });
    const isBrag = track.getCaptureHandle?.()?.handle === HANDLE;
    if (isBrag) s.getTracks().forEach((t) => t.stop()); else stream.current = s;
    track.addEventListener("ended", () => { dispatch({ type: "sharing_ended" }); if (recorder.current?.state === "recording") recorder.current.stop(); });
    track.addEventListener("mute", () => dispatch({ type: "source_paused", paused: true }));
    track.addEventListener("unmute", () => dispatch({ type: "source_paused", paused: false }));
    dispatch({ type: "shared", surface: surfaceOf(track.getSettings()), isBrag });
  }, [release]);

  const begin = useCallback(() => {
    if (recorder.current) return;
    const s = stream.current, type = pickMime((t) => MediaRecorder.isTypeSupported(t));
    if (!s || !type) return dispatch({ type: "problem", problem: "recorder_failed" });
    let r: MediaRecorder;
    try { r = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: VIDEO_BITS_PER_SECOND }); }
    catch { release(); return dispatch({ type: "problem", problem: "recorder_failed" }); }
    const mime = baseMime(type), chunks: Blob[] = [];
    let size = 0, startedAt = 0;
    r.onstart = () => { startedAt = performance.now(); dispatch({ type: "started", at: startedAt }); };
    r.ondataavailable = (e) => {
      if (e.data.size) { chunks.push(e.data); size += e.data.size; }
      if (r.state !== "recording") return;
      // Checked here because timers slow down while the founder works in another tab. This doesn't.
      if (performance.now() - startedAt >= RECORDING.stopMs) void stop("time_limit");
      else if (size > RECORDING.maxBytes - 10_000_000) void stop("size_limit");
    };
    r.onerror = () => void stop("recorder_error");
    r.onstop = () => { const at = performance.now(); release(); recorder.current = null; dispatch({ type: "finished", at, mime, blob: new Blob(chunks, { type: mime }) }); };
    recorder.current = r;
    try { r.start(1000); } catch { recorder.current = null; release(); dispatch({ type: "problem", problem: "recorder_failed" }); }
  }, [release, stop]);

  const counting = state.phase === "countdown" ? state.left : null;
  useEffect(() => {
    if (counting === null) return;
    if (counting === 0) return begin();
    const t = setTimeout(() => dispatch({ type: "tick" }), 1000);
    return () => clearTimeout(t);
  }, [counting, begin]);

  const cancel = useCallback(() => { release(); dispatch({ type: "cancel" }); }, [release]);
  const pick = useCallback(async (file: File) => {
    const r = await checkFile(file);
    dispatch("problem" in r ? { type: "problem", problem: r.problem } : { type: "picked", file, name: file.name, mime: r.mime });
  }, []);

  const send = useCallback(async (take: Take, uploaded: boolean) => {
    if (!supabaseConfig) return;
    const { url, key } = supabaseConfig;
    if (delivery.current?.take !== take) delivery.current = { take, path: `${workspaceId}/${projectId}/${crypto.randomUUID()}.${take.mime === "video/mp4" ? "mp4" : "webm"}`, jobKey: crypto.randomUUID(), session: {} };
    const d = delivery.current, stopper = new AbortController();
    upload.current = stopper;
    dispatch({ type: "send" });
    try {
      if (!uploaded) {
        const db = createBrowserClient(url, key);
        await uploadRecording({
          baseUrl: url, apiKey: key, bucket: "recordings", path: d.path, blob: take.blob, mime: take.mime, signal: stopper.signal, session: d.session,
          // Asked for each part, because a long upload can outlive one access token.
          token: async () => { const t = (await db.auth.getSession()).data.session?.access_token; if (!t) throw new UploadError("You've been signed out. Sign in again in another tab, then try again here.", false); return t; },
          onBytes: (bytes) => dispatch({ type: "progress", bytes }),
        });
        dispatch({ type: "uploaded" });
      }
      const r = await startJob({ projectId, kind: "process_recording", idempotencyKey: d.jobKey, payload: { uploadPath: d.path }, storyboardVersionId: versionId, sceneKey });
      if (!r.ok) return dispatch({ type: "send_failed", error: r.error });
      delivery.current = null;
      dispatch({ type: "queued" });
      onQueued();
    } catch (e) {
      dispatch({ type: "send_failed", error: stopper.signal.aborted ? "Upload paused. Use this take to continue." : e instanceof UploadError ? e.message : "Brag can't be reached right now. Your take is still here, so try again." });
    }
  }, [projectId, workspaceId, versionId, sceneKey, onQueued]);

  return {
    state, choose, stop, cancel, pick, send,
    acceptScreen: useCallback(() => dispatch({ type: "accept_screen" }), []),
    step: useCallback((by: 1 | -1, count: number) => dispatch({ type: "step", by, count }), []),
    discard: useCallback(() => dispatch({ type: "discard" }), []),
    pauseUpload: useCallback(() => upload.current?.abort(new Error("paused")), []),
  };
}
