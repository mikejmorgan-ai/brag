import { saveTake, type TakeInfo } from "./takes";

/** The finished scene may be up to 90 seconds, so this leaves room for a slow take without letting one run away. */
export const MAX_SECONDS = 180;
export const WARN_SECONDS = 150;
/**
 * Measured on real interface footage: VP9 kept 17px text sharpest for its size. The rate is a ceiling that only fast
 * motion reaches; a mostly still page uses far less.
 */
const BITS_PER_SECOND = 12_000_000;
const TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/mp4;codecs=avc1.640028", "video/webm", "video/mp4"];

export type Surface = "browser" | "window" | "monitor" | "unknown";
export interface Take { info: TakeInfo | null; blob: Blob; type: "webm" | "mp4" | "mov"; url: string; endedBy: "you" | "sharing" | "limit" | "file" | "saved" }
export type Phase =
  | { name: "idle"; error?: { title: string; detail: string } }
  | { name: "choosing" } | { name: "ready" } | { name: "countdown"; left: number }
  | { name: "recording"; seconds: number; step: number } | { name: "saving" } | { name: "review"; take: Take };
export interface RecorderState { phase: Phase; surface: Surface | null; cues: Window | null; hidden: boolean }
export interface SceneRef { projectId: string; sceneKey: string; captureHash: string; steps: number }

export const typeOf = (mime: string): "webm" | "mp4" | "mov" => (mime.includes("quicktime") ? "mov" : mime.includes("mp4") ? "mp4" : "webm");
export const canRecord = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices;

interface PictureInPicture { requestWindow(o: { width: number; height: number; preferInitialWindowPlacement?: boolean }): Promise<Window> }
const pip = () => (window as { documentPictureInPicture?: PictureInPicture }).documentPictureInPicture;
export const hasFloatingCues = () => !!pip();
interface FocusController { setFocusBehavior(b: "focus-captured-surface" | "no-focus-change"): void }
const FocusControl = () => (window as { CaptureController?: new () => FocusController }).CaptureController;

const DENIED = { title: "Nothing is being shared yet", detail: "When your browser asks what to share, pick your app's tab and choose Share. On a Mac, the browser also needs Screen Recording turned on in System Settings, under Privacy & Security." };
const BROKEN = { title: "Your computer didn't allow the recording", detail: "Close other screen-sharing apps, check that your browser may record the screen, then try again." };

/**
 * Owns the shared screen, the cue window and one recording at a time. It lives outside React so a re-render, or this
 * tab sitting in the background while the founder works in another one, can't disturb a recording.
 */
export class Recorder {
  #state: RecorderState = { phase: { name: "idle" }, surface: null, cues: null, hidden: false };
  readonly #listeners = new Set<() => void>();
  #scene: SceneRef | null = null;
  #stream: MediaStream | null = null;
  #media: MediaRecorder | null = null;
  #timer: { host: Window; id: number } | null = null;
  #startedAt = 0;
  #endedBy: Take["endedBy"] = "you";

  getState = () => this.#state;
  subscribe = (f: () => void) => { this.#listeners.add(f); return () => { this.#listeners.delete(f); }; };
  #set(next: Partial<RecorderState>) { this.#state = { ...this.#state, ...next }; for (const f of this.#listeners) f(); }
  get busy() { return ["countdown", "recording", "saving"].includes(this.#state.phase.name); }

  /** The first click. Opens the cue window, then asks what to share unless something is already shared. */
  async begin(scene: SceneRef) {
    if (this.busy) return;
    this.#dropTake();
    this.#scene = scene;
    this.#set({ phase: { name: this.#live() ? "ready" : "choosing" } });
    if (hasFloatingCues()) await this.openCues();
    if (this.#live()) return;
    // Opening the cue window can use up the click. Its own button then asks instead.
    if (navigator.userActivation && !navigator.userActivation.isActive && this.#state.cues) return;
    await this.share();
  }

  async openCues() {
    if (this.#state.cues && !this.#state.cues.closed) return this.#state.cues.focus();
    let win: Window | null = null;
    try { win = (await pip()?.requestWindow({ width: 400, height: 560 })) ?? null; } catch { /* Not allowed right now. The same cues are on this page. */ }
    win ??= pip() ? null : window.open("", "brag-cues", "popup,width=420,height=600");
    if (!win) return;
    const doc = win.document;
    doc.title = "Cues for your recording";
    doc.documentElement.lang = "en";
    for (const el of document.querySelectorAll('link[rel="stylesheet"], style')) {
      const copy = el.cloneNode(true) as HTMLElement;
      if (el instanceof HTMLLinkElement) copy.setAttribute("href", el.href);
      doc.head.append(copy);
    }
    win.addEventListener("pagehide", () => {
      if (this.#state.cues !== win) return;
      this.#set({ cues: null });
      if (this.#timer?.host !== win) return;
      if (this.#state.phase.name === "countdown") { this.#clear(); this.#set({ phase: { name: "ready" } }); } else this.#tick(window); // Keep time from this page instead.
    });
    this.#set({ cues: win });
  }
  #closeCues() { const w = this.#state.cues; if (w) { this.#set({ cues: null }); w.close(); } }

  /** Must run from a click, on this page or in the cue window. */
  async share() {
    this.#stopSharing();
    this.#set({ phase: { name: "choosing" } });
    try {
      const Focus = FocusControl();
      const controller = Focus ? new Focus() : undefined;
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: false,
        video: { cursor: "always", displaySurface: "browser", width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } } as MediaTrackConstraints,
        // Brag's own tab is never useful footage, and switching tabs halfway would break the scene.
        ...{ selfBrowserSurface: "exclude", surfaceSwitching: "exclude", systemAudio: "exclude", controller },
      });
      // With floating cues, go to the app. Without them, stay here, because Start is on this page.
      try { controller?.setFocusBehavior(this.#state.cues ? "focus-captured-surface" : "no-focus-change"); } catch { /* Only tabs and windows can be focused. */ }
      const track = stream.getVideoTracks()[0];
      if (!track) throw new DOMException("No picture", "NotReadableError");
      track.contentHint = "text";
      // A still page otherwise sends no frames, which would cut the final pause off the end of the scene.
      await track.applyConstraints({ width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { min: 10, ideal: 30, max: 30 } }).catch(() => {});
      track.onended = () => this.#sharingEnded();
      track.onmute = () => this.#set({ hidden: true });
      track.onunmute = () => this.#set({ hidden: false });
      this.#stream = stream;
      const s = track.getSettings().displaySurface;
      this.#set({ phase: { name: "ready" }, hidden: false, surface: s === "browser" || s === "window" || s === "monitor" ? s : "unknown" });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      this.#closeCues();
      this.#set({ phase: { name: "idle", error: name === "NotAllowedError" || name === "AbortError" || name === "InvalidStateError" ? DENIED : BROKEN } });
    }
  }
  #live() { return !!this.#stream?.getVideoTracks().some((t) => t.readyState === "live"); }

  start() {
    if (this.#state.phase.name !== "ready" || !this.#live()) return;
    let left = 3;
    this.#set({ phase: { name: "countdown", left } });
    this.#every(1000, () => { if (--left > 0) this.#set({ phase: { name: "countdown", left } }); else { this.#clear(); this.#record(); } });
  }
  #record() {
    const scene = this.#scene!, stream = this.#stream!;
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const pieces: Blob[] = [];
    let info: TakeInfo;
    try {
      const media = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITS_PER_SECOND });
      this.#media = media;
      media.ondataavailable = (e) => {
        if (!e.data.size) return;
        pieces.push(e.data);
        info = { ...info, seconds: this.#elapsed(), bytes: info.bytes + e.data.size };
        void saveTake(info, e.data);
        this.#checkLimit(); // Arrives every second even when this tab's timers are slowed down.
      };
      media.onerror = () => this.stop();
      media.onstop = () => this.#finish(pieces, info);
      media.onstart = () => { this.#startedAt = performance.now(); this.#set({ phase: { name: "recording", seconds: 0, step: 0 } }); this.#tick(this.#state.cues ?? window); };
      info = { id: crypto.randomUUID(), projectId: scene.projectId, sceneKey: scene.sceneKey, captureHash: scene.captureHash, mimeType: media.mimeType || mimeType, startedAt: Date.now(), seconds: 0, bytes: 0, jobId: null };
      this.#endedBy = "you"; this.#startedAt = performance.now();
      media.start(1000);
    } catch { this.#stopSharing(); this.#closeCues(); this.#set({ phase: { name: "idle", error: BROKEN } }); }
  }
  #elapsed = () => (performance.now() - this.#startedAt) / 1000;
  #tick(host: Window) {
    const p = this.#state.phase;
    if (p.name !== "recording") return;
    this.#every(250, () => {
      const now = this.#state.phase;
      if (now.name !== "recording") return;
      const seconds = Math.floor(this.#elapsed());
      if (seconds !== now.seconds) this.#set({ phase: { ...now, seconds } });
      this.#checkLimit();
    }, host);
  }
  #checkLimit() { if (this.#state.phase.name === "recording" && this.#elapsed() >= MAX_SECONDS) { this.#endedBy = "limit"; this.stop(); } }

  step(by: 1 | -1) {
    const p = this.#state.phase;
    if (p.name === "recording") this.#set({ phase: { ...p, step: Math.max(0, Math.min(this.#scene!.steps - 1, p.step + by)) } });
  }
  stop() {
    if (this.#state.phase.name !== "recording") return;
    this.#clear();
    this.#set({ phase: { name: "saving" } });
    if (this.#media && this.#media.state !== "inactive") this.#media.stop();
    // Works because the click on Stop came from the cue window. Harmless otherwise.
    window.focus();
  }
  #finish(pieces: Blob[], info: TakeInfo) {
    this.#clear();
    this.#media = null;
    this.#closeCues();
    const blob = new Blob(pieces, { type: info.mimeType.split(";")[0] });
    if (!blob.size) return this.#set({ phase: { name: "idle", error: BROKEN } });
    this.review(blob, info, this.#endedBy);
  }
  #sharingEnded() {
    this.#stream = null;
    this.#set({ surface: null });
    // The browser stops the recorder itself when its only track ends, so what was recorded is kept.
    if (this.#state.phase.name === "recording") { this.#endedBy = "sharing"; this.stop(); return; }
    if (["ready", "countdown"].includes(this.#state.phase.name)) {
      this.#clear(); this.#closeCues();
      this.#set({ phase: { name: "idle", error: { title: "Sharing stopped", detail: "Nothing was recorded. Start again when you're ready." } } });
    }
  }

  review(blob: Blob, info: TakeInfo | null, endedBy: Take["endedBy"]) {
    this.#dropTake();
    this.#set({ phase: { name: "review", take: { info, blob, type: typeOf(blob.type), url: URL.createObjectURL(blob), endedBy } } });
  }
  fail(title: string, detail: string) { this.#dropTake(); this.#set({ phase: { name: "idle", error: { title, detail } } }); }
  /** Back to the start for this scene. Sharing stays on, so the next scene doesn't ask again. */
  reset() {
    if (this.busy) return;
    this.#clear(); this.#dropTake(); this.#closeCues();
    this.#set({ phase: { name: "idle" } });
  }
  endSharing() { this.#stopSharing(); this.reset(); }
  dispose() { this.#clear(); if (this.#media?.state === "recording") this.#media.stop(); this.#stopSharing(); this.#closeCues(); this.#dropTake(); }

  #stopSharing() { for (const t of this.#stream?.getTracks() ?? []) { t.onended = null; t.stop(); } this.#stream = null; if (this.#state.surface) this.#set({ surface: null }); }
  #dropTake() { const p = this.#state.phase; if (p.name === "review") URL.revokeObjectURL(p.take.url); }
  /** Timers run in the cue window when it's open: browsers slow them down in a tab that isn't visible. */
  #every(ms: number, f: () => void, host: Window = this.#state.cues ?? window) { this.#clear(); this.#timer = { host, id: host.setInterval(f, ms) }; }
  #clear() { if (this.#timer) { try { this.#timer.host.clearInterval(this.#timer.id); } catch { /* That window is gone, and its timers with it. */ } this.#timer = null; } }
}
