import { join } from "node:path";
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import { JobError } from "@brag/contracts";

let ready = false;
/** Bundled files only, so a render looks the same on every machine. */
export function loadFonts() {
  if (ready) return;
  const dir = join(import.meta.dirname, "../../assets/fonts");
  for (const [file, name] of [["Inter-Medium.otf", "Brag Medium"], ["Inter-Bold.otf", "Brag Bold"]] as const)
    if (!GlobalFonts.registerFromPath(join(dir, file), name)) throw new Error(`Font ${file} didn't load`);
  ready = true;
}
export const font = (weight: "Medium" | "Bold", px: number) => `${px}px "Brag ${weight}"`;

let shared: SKRSContext2D | undefined;
export function measurer(): SKRSContext2D { loadFonts(); return (shared ??= createCanvas(8, 8).getContext("2d")); }

/** Inter covers Latin, Greek and Cyrillic. Anything else would be drawn as empty boxes, so say so instead. */
export function assertDrawable(where: string, text: string) {
  const bad = /[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]|\p{Emoji_Presentation}/u.exec(text);
  if (bad) throw new JobError("unsupported_characters", `${where} uses a character Brag can't draw yet: "${bad[0]}". Latin, Greek and Cyrillic letters are supported.`);
}

export function wrap(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (let word of text.trim().split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) { line = next; continue; }
    if (line) lines.push(line);
    // A single word wider than the line, such as a long web address, breaks between letters.
    while (ctx.measureText(word).width > maxWidth) {
      const chars = [...word];
      let n = chars.length - 1;
      while (n > 1 && ctx.measureText(chars.slice(0, n).join("")).width > maxWidth) n--;
      lines.push(chars.slice(0, n).join("")); word = chars.slice(n).join("");
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}
/** Evens out line lengths so a headline doesn't end in one stray word. */
export function balance(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const best = wrap(ctx, text, maxWidth);
  if (best.length < 2) return best;
  let lo = maxWidth / 2, hi = maxWidth;
  while (hi - lo > 8) { const mid = (lo + hi) / 2; if (wrap(ctx, text, mid).length <= best.length) hi = mid; else lo = mid; }
  return wrap(ctx, text, hi);
}
export interface Block { lines: string[]; px: number; lineHeight: number; width: number; height: number; font: string }
/** The largest size, from a short list, at which the text fits its box. */
export function fit(text: string, o: { weight: "Medium" | "Bold"; sizes: number[]; maxWidth: number; maxLines: number; leading?: number }): Block {
  const ctx = measurer();
  let out: Block | undefined;
  for (const px of o.sizes) {
    ctx.font = font(o.weight, px);
    const lines = balance(ctx, text, o.maxWidth), lineHeight = Math.round(px * (o.leading ?? 1.2));
    out = { lines, px, lineHeight, width: Math.ceil(Math.max(0, ...lines.map((l) => ctx.measureText(l).width))), height: lines.length * lineHeight, font: ctx.font };
    if (lines.length <= o.maxLines) return out;
  }
  if (!out) throw new Error("No sizes given");
  return out;
}
export function drawBlock(ctx: SKRSContext2D, b: Block, x: number, y: number, color: string, align: "left" | "center" = "left") {
  ctx.font = b.font; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "alphabetic";
  b.lines.forEach((l, i) => ctx.fillText(l, x, y + i * b.lineHeight + b.lineHeight / 2 + b.px * 0.36));
}
