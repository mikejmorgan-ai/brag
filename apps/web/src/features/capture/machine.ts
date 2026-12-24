import { RECORDING } from "./limits.ts";

/** What the browser says was shared. Firefox and Safari don't say, so "unknown" is normal there. */
export type Surface = "browser" | "window" | "monitor" | "unknown";
export type StopReason = "button" | "sharing_ended" | "time_limit" | "size_limit" | "recorder_error";
export type Problem = "denied" | "picker_failed" | "brag_tab" | "sharing_ended_early" | "recorder_failed" | "too_short" | "empty" | "too_large" | "not_a_video" | "quicktime";
export interface Take {
  source: "recorded" | "file"; blob: Blob; mime: "video/webm" | "video/mp4";
  /** Time between start and stop. Null for files, whose length only the preview or the worker can tell. */
  durationMs: number | null;
  stoppedBy: StopReason | null; surface: Surface | null; name: string | null;
}
export interface Review { phase: "review"; take: Take; uploaded: boolean; error: string | null; problem: Problem | null }
/** `back` is an unsent take the founder is replacing. It's only given up once a better one exists. */
type Attempt = { back: Review | null };
export type State =
  | { phase: "idle"; problem: Problem | null; sent: boolean }
  | ({ phase: "choosing" } & Attempt)
  | ({ phase: "confirm" } & Attempt) // They picked a whole screen.
  | ({ phase: "countdown"; left: number; surface: Surface } & Attempt)
  | ({ phase: "recording"; startedAt: number; step: number; surface: Surface; paused: boolean } & Attempt)
  | ({ phase: "finishing"; startedAt: number; surface: Surface; by: StopReason } & Attempt)
  | Review
  | { phase: "sending"; take: Take; bytes: number; uploaded: boolean };
export type Event =
  | { type: "choose" } | { type: "shared"; surface: Surface; isBrag: boolean } | { type: "problem"; problem: Problem }
  | { type: "accept_screen" } | { type: "cancel" } | { type: "tick" } | { type: "started"; at: number }
  | { type: "step"; by: 1 | -1; count: number } | { type: "source_paused"; paused: boolean }
  | { type: "stop"; by: StopReason } | { type: "sharing_ended" } | { type: "finished"; at: number; blob: Blob; mime: Take["mime"] }
  | { type: "picked"; file: Blob; name: string; mime: Take["mime"] } | { type: "discard" }
  | { type: "send" } | { type: "progress"; bytes: number } | { type: "uploaded" } | { type: "send_failed"; error: string } | { type: "queued" };

export const initial: State = { phase: "idle", problem: null, sent: false };
const idle = (problem: Problem | null = null, sent = false): State => ({ phase: "idle", problem, sent });
const review = (take: Take, over: Partial<Review> = {}): Review => ({ phase: "review", take, uploaded: false, error: null, problem: null, ...over });
const home = (back: Review | null, problem: Problem | null = null): State => (back ? { ...back, problem, error: null } : idle(problem));
/** Leaving now would lose something. */
export const holdsWork = (s: State) => ["countdown", "recording", "finishing", "review", "sending"].includes(s.phase) || ("back" in s && s.back !== null);

/** Every rule about what can follow what. Events that don't apply to the current phase change nothing. */
export function reduce(s: State, e: Event): State {
  switch (e.type) {
    case "choose":
      if (s.phase === "review") return { phase: "choosing", back: s };
      return s.phase === "idle" ? { phase: "choosing", back: null } : s.phase === "confirm" ? { phase: "choosing", back: s.back } : s;
    case "shared":
      if (s.phase !== "choosing") return s;
      if (e.isBrag) return home(s.back, "brag_tab");
      return e.surface === "monitor" ? { phase: "confirm", back: s.back } : { phase: "countdown", left: 3, surface: e.surface, back: s.back };
    case "problem":
      if (s.phase === "sending" || s.phase === "recording") return s;
      return s.phase === "review" ? home(s, e.problem) : home("back" in s ? s.back : null, e.problem);
    case "accept_screen": return s.phase === "confirm" ? { phase: "countdown", left: 3, surface: "monitor", back: s.back } : s;
    case "cancel": return s.phase === "confirm" || s.phase === "countdown" ? home(s.back) : s;
    case "tick": return s.phase === "countdown" && s.left > 0 ? { ...s, left: s.left - 1 } : s;
    case "started": return s.phase === "countdown" ? { phase: "recording", startedAt: e.at, step: 0, surface: s.surface, paused: false, back: s.back } : s;
    case "step": return s.phase === "recording" ? { ...s, step: Math.max(0, Math.min(e.count - 1, s.step + e.by)) } : s;
    case "source_paused": return s.phase === "recording" ? { ...s, paused: e.paused } : s;
    case "stop": return s.phase === "recording" ? { phase: "finishing", startedAt: s.startedAt, surface: s.surface, by: e.by, back: s.back } : s;
    case "sharing_ended":
      if (s.phase === "recording") return { phase: "finishing", startedAt: s.startedAt, surface: s.surface, by: "sharing_ended", back: s.back };
      return s.phase === "countdown" || s.phase === "confirm" ? home(s.back, "sharing_ended_early") : s;
    case "finished": {
      if (s.phase !== "finishing") return s;
      const durationMs = Math.max(0, Math.round(e.at - s.startedAt));
      if (e.blob.size === 0) return home(s.back, s.by === "recorder_error" ? "recorder_failed" : "empty");
      if (durationMs < RECORDING.minMs) return home(s.back, "too_short");
      if (e.blob.size > RECORDING.maxBytes) return home(s.back, "too_large");
      return review({ source: "recorded", blob: e.blob, mime: e.mime, durationMs, stoppedBy: s.by, surface: s.surface, name: null });
    }
    case "picked":
      if (s.phase !== "idle" && s.phase !== "review") return s;
      return review({ source: "file", blob: e.file, mime: e.mime, durationMs: null, stoppedBy: null, surface: null, name: e.name });
    case "discard": return s.phase === "review" ? idle() : s;
    case "send": return s.phase === "review" ? { phase: "sending", take: s.take, uploaded: s.uploaded, bytes: s.uploaded ? s.take.blob.size : 0 } : s;
    case "progress": return s.phase === "sending" ? { ...s, bytes: Math.min(e.bytes, s.take.blob.size) } : s;
    case "uploaded": return s.phase === "sending" ? { ...s, uploaded: true, bytes: s.take.blob.size } : s;
    case "send_failed": return s.phase === "sending" ? review(s.take, { uploaded: s.uploaded, error: e.error }) : s;
    case "queued": return s.phase === "sending" ? idle(null, true) : s;
  }
}
