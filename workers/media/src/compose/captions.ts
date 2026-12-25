import { balance, font, measurer, type Block } from "./text.ts";
import type { Cue, Rect, Word } from "./types.ts";
import { HEIGHT, LANE, SAFE, WIDTH } from "./types.ts";

export const CAPTION = { px: 46, lineHeight: 60, maxWidth: 1480, padX: 14, padY: 4, maxLines: 1, targetChars: 40 } as const;
const ends = (w: Word) => /[.!?…]["'”’)]*$/.test(w.text);
const JOINERS = /^(and|or|but|so|to|with|from|that|which|when|where|how|in|on|at|for|of|is|are|as|by|a|an|the)$/i;
const len = (ws: Word[]) => ws.reduce((n, w) => n + w.text.length + 1, -1);
const lines = (ws: Word[]) => { const c = measurer(); c.font = font("Bold", CAPTION.px); return balance(c, ws.map((w) => w.text).join(" "), CAPTION.maxWidth); };

/** Groups words into short, one-line captions. Start times are always a real word's start. */
export function buildCues(words: Word[], sceneEndMs: number): Cue[] {
  const sentences: Word[][] = [];
  let current: Word[] = [];
  words.forEach((w, i) => {
    current.push(w);
    const next = words[i + 1];
    if (!next || ends(w) || next.speaker !== w.speaker || next.startMs - w.endMs > 700) { sentences.push(current); current = []; }
  });
  const groups: Word[][] = [];
  for (const s of sentences) {
    const parts = split(s, Math.ceil(len(s) / CAPTION.targetChars));
    const prev = groups.at(-1), first = parts[0]!;
    // "Done. Now open it." reads better as one caption than as two flashes.
    if (prev && parts.length === 1 && prev[0]!.speaker === first[0]!.speaker && Math.min(len(prev), len(first)) < 12 && len(prev) + len(first) < CAPTION.targetChars && first[0]!.startMs - prev.at(-1)!.endMs < 700) prev.push(...first);
    else groups.push(...parts);
  }
  return groups.map((g, i) => {
    const next = groups[i + 1]?.[0]?.startMs ?? sceneEndMs, startMs = g[0]!.startMs, spoken = g.at(-1)!.endMs;
    // A caption may stay up a moment after its last word, never into the next one.
    return { startMs, endMs: Math.max(startMs + 1, Math.min(next, sceneEndMs, spoken + 350)), lines: lines(g), words: g };
  });
}
function split(s: Word[], n: number): Word[][] {
  if (n <= 1 && lines(s).length <= CAPTION.maxLines) return [s];
  if (s.length === 1) return [s];
  const goal = len(s) / Math.max(2, n);
  let best = 1, score = Infinity, size = 0;
  for (let i = 1; i < s.length; i++) {
    size += s[i - 1]!.text.length + 1;
    const last = s[i - 1]!.text, next = s[i]!.text;
    // Break where a reader would pause, and never inside a name such as "Brightwater Studio".
    const cost = Math.abs(size - goal) - (/[,;:]$/.test(last) ? 14 : JOINERS.test(next) ? 7 : 0) + (/^\p{Lu}/u.test(last) && /^\p{Lu}/u.test(next) && !/[,;:]$/.test(last) ? 16 : 0) + (JOINERS.test(last) ? 6 : 0);
    if (cost < score) { score = cost; best = i; }
  }
  const rest = s.slice(best);
  return [...split(s.slice(0, best), 1), ...split(rest, Math.ceil(len(rest) / CAPTION.targetChars))];
}

export function captionBox(cue: Cue, place: "bottom" | "top"): { rect: Rect; block: Block } {
  const c = measurer();
  c.font = font("Bold", CAPTION.px);
  const width = Math.ceil(Math.max(...cue.lines.map((l) => c.measureText(l).width)));
  const height = cue.lines.length * CAPTION.lineHeight;
  const rect = { width: width + CAPTION.padX * 2, height: height + CAPTION.padY * 2, x: 0, y: 0 };
  rect.x = Math.round((WIDTH - rect.width) / 2);
  rect.y = place === "bottom" ? Math.min(HEIGHT - SAFE - rect.height, LANE.y) : SAFE;
  return { rect, block: { lines: cue.lines, px: CAPTION.px, lineHeight: CAPTION.lineHeight, width, height, font: c.font } };
}

const stamp = (ms: number, sep: string) => {
  const t = Math.max(0, Math.round(ms)), p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(t / 3_600_000))}:${p(Math.floor(t / 60_000) % 60)}:${p(Math.floor(t / 1000) % 60)}${sep}${p(t % 1000, 3)}`;
};
export const toSrt = (cues: Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.startMs, ",")} --> ${stamp(c.endMs, ",")}\n${c.lines.join("\n")}\n`).join("\n");
const vtt = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const toVtt = (cues: Cue[]) => `WEBVTT\n\n${cues.map((c) => `${stamp(c.startMs, ".")} --> ${stamp(c.endMs, ".")}\n${c.lines.map(vtt).join("\n")}\n`).join("\n")}`;
