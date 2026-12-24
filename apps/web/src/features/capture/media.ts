import { RECORDING } from "./limits.ts";
import type { Problem, Surface, Take } from "./machine.ts";

/** VP9 keeps small text sharpest. Safari only offers MP4. */
export const MIME_CANDIDATES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4;codecs=avc1.640028", "video/mp4"] as const;
export const pickMime = (supported: (type: string) => boolean): string | null => MIME_CANDIDATES.find(supported) ?? null;
export const baseMime = (type: string): Take["mime"] => (type.startsWith("video/mp4") ? "video/mp4" : "video/webm");
export const VIDEO_BITS_PER_SECOND = 8_000_000;

export function surfaceOf(settings: { displaySurface?: string }): Surface {
  const s = settings.displaySurface;
  return s === "browser" || s === "window" || s === "monitor" ? s : "unknown";
}

export type Support = "ok" | "no_capture" | "no_recorder" | "insecure";
export function recordingSupport(w: { isSecureContext: boolean; navigator: { mediaDevices?: { getDisplayMedia?: unknown } }; MediaRecorder?: { isTypeSupported(t: string): boolean } }): Support {
  if (!w.isSecureContext) return "insecure";
  if (typeof w.navigator.mediaDevices?.getDisplayMedia !== "function") return "no_capture";
  return w.MediaRecorder && pickMime((t) => w.MediaRecorder!.isTypeSupported(t)) ? "ok" : "no_recorder";
}

/** Reads the first bytes: names and types reported by the browser come from the file's extension. */
export async function checkFile(file: Blob): Promise<{ mime: Take["mime"] } | { problem: Problem }> {
  if (file.size === 0) return { problem: "empty" };
  if (file.size > RECORDING.maxBytes) return { problem: "too_large" };
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const text = String.fromCharCode(...b.slice(4, 12));
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "video/webm" };
  if (text.startsWith("ftypqt")) return { problem: "quicktime" };
  return text.startsWith("ftyp") ? { mime: "video/mp4" } : { problem: "not_a_video" };
}

export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
export const megabytes = (bytes: number) => (bytes < 100_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`);
