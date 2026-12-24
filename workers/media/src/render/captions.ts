import type { Alignment, Box } from "@brag/contracts";
import { CAPTION, FRAME, inside, overlap, SAFE, VIDEO } from "./layout.ts";

export interface Cue { startMs: number; endMs: number; text: string }
export interface PlacedCue extends Cue { box: Box }

/** Groups really-timed words into short lines. Breaks at sentences, pauses and the line limit. */
export function buildCues(words: Alignment["words"], offsetMs: number, limitMs: number): Cue[] {
  const groups: Alignment["words"][] = [];
  let line: Alignment["words"] = [];
  const size = (l: Alignment["words"]) => l.reduce((n, w) => n + w.text.length + 1, -1);
  const close = () => { if (line.length) groups.push(line); line = []; };
  for (const [i, w] of words.entries()) {
    const prev = words[i - 1];
    if (line.length && prev && (w.startMs - prev.endMs > 700 || size([...line, w]) > CAPTION.maxChars || /[.!?]["”’)]?$/.test(prev.text))) close();
    line.push(w);
    // Prefer to break after a comma once the line is a fair length.
    if (/[,;:]$/.test(w.text) && size(line) > CAPTION.maxChars * 0.6) close();
  }
  close();
  // Move words back from a full line so the next one isn't left with a scrap.
  groups.forEach((g, i) => {
    const before = groups[i - 1];
    if (!before || /[.!?,;:]["”’)]?$/.test(before.at(-1)!.text)) return;
    while (before.length > 3 && size(g) < CAPTION.maxChars * 0.4 && size([before.at(-1)!, ...g]) <= CAPTION.maxChars) g.unshift(before.pop()!);
  });
  return groups.map((g, i) => {
    const startMs = offsetMs + g[0]!.startMs, next = groups[i + 1]?.[0];
    const ends = Math.max(offsetMs + g.at(-1)!.endMs + 250, startMs + 1000);
    return { startMs: Math.round(startMs), endMs: Math.round(Math.min(ends, next ? offsetMs + next.startMs : limitMs, limitMs)), text: g.map((w) => w.text).join(" ") };
  }).filter((c) => c.endMs > c.startMs);
}

/** One line, centered in the band under the recording, where it can't cover a focus area or anything else in the app. */
export const placeCues = (cues: readonly Cue[], measure: (text: string) => number): PlacedCue[] => cues.map((c) => {
  const width = Math.ceil(measure(c.text)) + CAPTION.padX * 2;
  return { ...c, box: { x: Math.round((VIDEO.width - width) / 2), y: CAPTION.y, width, height: CAPTION.height } };
});

export function captionProblems(cues: readonly PlacedCue[], durationMs: number): string[] {
  return cues.flatMap((c, i) => [
    !inside(c.box, SAFE) && `Line ${i + 1} is outside the safe area.`,
    overlap(c.box, FRAME.narrated) > 0 && `Line ${i + 1} covers the recording.`,
    (c.startMs < 0 || c.endMs > durationMs || c.endMs <= c.startMs) && `Line ${i + 1} is outside the video.`,
    i > 0 && c.startMs < cues[i - 1]!.endMs && `Line ${i + 1} overlaps the one before it.`,
  ].filter((x): x is string => !!x));
}

const stamp = (ms: number, mark: "," | ".") => {
  const p = (n: number, l = 2) => String(Math.floor(n)).padStart(l, "0");
  return `${p(ms / 3_600_000)}:${p((ms / 60_000) % 60)}:${p((ms / 1000) % 60)}${mark}${p(ms % 1000, 3)}`;
};
export const toSrt = (cues: readonly Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.startMs, ",")} --> ${stamp(c.endMs, ",")}\n${c.text.replaceAll("-->", "→")}\n`).join("\n");
const vttText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const toVtt = (cues: readonly Cue[]) => `WEBVTT\n\n${cues.map((c, i) => `${i + 1}\n${stamp(c.startMs, ".")} --> ${stamp(c.endMs, ".")}\n${vttText(c.text)}\n`).join("\n")}`;
