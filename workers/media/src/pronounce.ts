import type { Alignment } from "@brag/contracts";

export interface Pronunciation { from: string; to: string }
/** One stretch of the script and the stretch of spoken text that replaced it (identical when untouched). */
interface Span { written: [number, number]; spoken: [number, number]; replaced: boolean }
export interface Spoken { text: string; spans: Span[] }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Builds the text sent to the voice provider. Matches whole words, case-sensitively, longest first, in a
 * single pass: a replacement is never itself replaced. Whitespace is collapsed first in both texts.
 */
export function speak(narration: string, pronunciations: readonly Pronunciation[]): Spoken {
  const written = tidy(narration);
  const list = pronunciations.filter((p) => tidy(p.from) && tidy(p.to)).map((p) => ({ from: tidy(p.from), to: tidy(p.to) })).sort((a, b) => b.from.length - a.from.length);
  const spans: Span[] = [];
  let text = "", at = 0;
  const push = (from: number, to: number, spoken: string, replaced: boolean) => {
    if (from === to) return;
    spans.push({ written: [from, to], spoken: [text.length, text.length + spoken.length], replaced });
    text += spoken;
  };
  if (list.length) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map((p) => escape(p.from)).join("|")})(?![\\p{L}\\p{N}])`, "gu");
    for (const m of written.matchAll(pattern)) {
      const to = list.find((p) => p.from === m[0])!.to;
      push(at, m.index, written.slice(at, m.index), false);
      push(m.index, m.index + m[0].length, to, true);
      at = m.index + m[0].length;
    }
  }
  push(at, written.length, written.slice(at), false);
  return { text, spans };
}

const tokens = (s: string) => [...s.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));

/**
 * Moves the provider's timings from the spoken words back to the written ones. A written word covers every
 * spoken word it became ("SQL" → "ess cue ell"); written words that were spoken as one share its time rather
 * than getting an invented split. Returns null if the timed words aren't exactly the text that was sent.
 */
export function alignWritten(narration: string, spoken: Spoken, timed: Alignment): Alignment | null {
  const said = tokens(spoken.text);
  if (said.length !== timed.words.length || said.some((t, i) => t.text !== timed.words[i]!.text)) return null;
  const words = [];
  for (const w of tokens(tidy(narration))) {
    const ranges = spoken.spans.filter((s) => s.written[0] < w.end && s.written[1] > w.start).map((s): [number, number] => s.replaced ? s.spoken
      : [s.spoken[0] + Math.max(0, w.start - s.written[0]), s.spoken[0] + Math.min(s.written[1], w.end) - s.written[0]]);
    const hit = said.flatMap((t, i) => ranges.some(([a, b]) => t.start < b && t.end > a) ? [timed.words[i]!] : []);
    if (!hit.length) return null;
    words.push({ text: w.text, startMs: hit[0]!.startMs, endMs: hit.at(-1)!.endMs });
  }
  return { words };
}
