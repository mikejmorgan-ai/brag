import type { Alignment } from "@brag/contracts";
import type { TextSpan } from "@brag/contracts/rules";

type Word = Alignment["words"][number];
interface Token { start: number; end: number }
const tokens = (s: string): Token[] => [...s.matchAll(/\S+/gu)].map((m) => ({ start: m.index, end: m.index + m[0].length }));

/** Groups a provider's per-character times into words. Null when the characters aren't the text we sent. */
export function wordsFromCharacters(text: string, chars: string[], starts: number[], ends: number[]): Alignment | null {
  if (chars.length === 0 || chars.length !== starts.length || chars.length !== ends.length || chars.join("") !== text) return null;
  const words: Word[] = [];
  let at = 0, word: Word | null = null, last = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!, s = Math.round(starts[i]! * 1000), e = Math.round(ends[i]! * 1000);
    if (!(s >= 0) || !(e >= s) || s + 1 < last) return null;
    last = s; at += c.length;
    if (/^\s*$/u.test(c)) { if (word) words.push(word); word = null; continue; }
    word = word ? { text: word.text + c, startMs: word.startMs, endMs: Math.max(word.endMs, e) } : { text: c, startMs: s, endMs: e };
  }
  if (word) words.push(word);
  return at === text.length ? { words } : null;
}

/**
 * Moves timings from the spoken text back to the words the user wrote. When a substitution covers several
 * written words, they share one entry with the real start and end: splitting it would invent timings.
 */
export function mapToWritten(narration: string, spokenText: string, spans: TextSpan[], spoken: Alignment | null): Alignment | null {
  if (!spoken) return null;
  const written = narration.trim();
  const said = tokens(spokenText);
  if (said.length !== spoken.words.length || said.some((t, i) => spokenText.slice(t.start, t.end) !== spoken.words[i]!.text)) return null;
  const units: { start: number; end: number; first: number; last: number }[] = [];
  for (const t of tokens(written)) {
    let from = Infinity, to = -Infinity;
    for (const s of spans) {
      const a = Math.max(t.start, s.written[0]), b = Math.min(t.end, s.written[1]);
      if (a >= b) continue;
      // Copied text maps letter for letter; replaced text only as a whole.
      from = Math.min(from, s.replaced ? s.spoken[0] : s.spoken[0] + a - s.written[0]);
      to = Math.max(to, s.replaced ? s.spoken[1] : s.spoken[0] + b - s.written[0]);
    }
    const first = said.findIndex((x) => x.end > from && x.start < to);
    if (first < 0) return null;
    const last = said.findLastIndex((x) => x.end > from && x.start < to);
    const prev = units.at(-1);
    if (prev && prev.last >= first) { prev.end = t.end; prev.last = Math.max(prev.last, last); }
    else units.push({ start: t.start, end: t.end, first, last });
  }
  return { words: units.map((u) => ({ text: written.slice(u.start, u.end).replace(/\s+/g, " "), startMs: spoken.words[u.first]!.startMs, endMs: spoken.words[u.last]!.endMs })) };
}
