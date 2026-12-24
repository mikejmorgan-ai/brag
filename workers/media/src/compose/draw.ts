import type { Image, SKRSContext2D } from "@napi-rs/canvas";
import type { TimelineEvent } from "@brag/contracts";
import { FPS, readingMs, type VideoText } from "@brag/contracts/rules";
import { captionBox } from "./captions.ts";
import { focusRects, overlaps, project, type Shot, type View } from "./camera.ts";
import { drawBlock, fit, type Block } from "./text.ts";
import { mix, type Theme } from "./theme.ts";
import { HEIGHT, SAFE, WIDTH, type CompositionScene, type Cue, type PlacedBox, type Rect } from "./types.ts";

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const out = (t: number) => 1 - (1 - clamp01(t)) ** 3;
/** Fades and lifts an element in, starting at a frame. */
function enter(ctx: SKRSContext2D, f: number, at: number, draw: () => void) {
  const t = out((f - at) / 18);
  if (t <= 0) return;
  ctx.save(); ctx.globalAlpha *= t; ctx.translate(0, (1 - t) * 22); draw(); ctx.restore();
}

export interface LogoArt { image: Image; plate: string | null }
const LEFT = 180, TEXT_WIDTH = WIDTH - LEFT * 2;
function logoSize(logo: LogoArt, maxW: number, maxH: number) { const k = Math.min(maxW / logo.image.width, maxH / logo.image.height); return { w: logo.image.width * k, h: logo.image.height * k }; }
function drawLogo(ctx: SKRSContext2D, logo: LogoArt, x: number, y: number, s: { w: number; h: number }) {
  if (logo.plate) { ctx.fillStyle = logo.plate; ctx.beginPath(); ctx.roundRect(x - 20, y - 20, s.w + 40, s.h + 40, 18); ctx.fill(); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(logo.image, x, y, s.w, s.h);
}
function ground(ctx: SKRSContext2D, t: Theme) { ctx.fillStyle = t.background; ctx.fillRect(0, 0, WIDTH, HEIGHT); }

export function drawOpening(ctx: SKRSContext2D, f: number, t: Theme, text: VideoText, logo: LogoArt | null) {
  ground(ctx, t);
  const title = fit(text.opening, { weight: "Bold", sizes: [116, 100, 86, 74, 62], maxWidth: TEXT_WIDTH, maxLines: 3, leading: 1.12 });
  const site = text.site && fit(text.site, { weight: "Medium", sizes: [36, 30, 26], maxWidth: TEXT_WIDTH, maxLines: 1 });
  const s = logo && logoSize(logo, 420, 120);
  const height = (s ? s.h + 64 : 0) + 8 + 40 + title.height + (site ? 32 + site.height : 0);
  let y = (HEIGHT - height) / 2;
  if (logo && s) { const at = y; enter(ctx, f, 0, () => drawLogo(ctx, logo, LEFT + (logo.plate ? 20 : 0), at, s)); y += s.h + 64; }
  ctx.fillStyle = t.accent; ctx.fillRect(LEFT, y, 120 * out((f - 3) / 20), 8); y += 48;
  const titleY = y; enter(ctx, f, 6, () => drawBlock(ctx, title, LEFT, titleY, t.text));
  if (site) enter(ctx, f, 14, () => drawBlock(ctx, site, LEFT, titleY + title.height + 32, t.muted));
}

export function drawEnding(ctx: SKRSContext2D, f: number, t: Theme, text: VideoText, logo: LogoArt | null) {
  ground(ctx, t);
  const title = fit(text.closing, { weight: "Bold", sizes: [96, 84, 72, 62], maxWidth: TEXT_WIDTH, maxLines: 3, leading: 1.14 });
  const cta = text.callToAction && fit(text.callToAction, { weight: "Bold", sizes: [48, 42, 36, 32], maxWidth: 1200, maxLines: 2 });
  const site = text.site && fit(text.site, { weight: "Medium", sizes: [38, 32, 26], maxWidth: TEXT_WIDTH, maxLines: 1 });
  const s = logo && logoSize(logo, 340, 100);
  const pill = cta ? cta.height + 56 : 0;
  const height = (s ? s.h + 60 : 0) + title.height + (cta ? 56 + pill : 0) + (site ? 40 + site.height : 0);
  let y = (HEIGHT - height) / 2;
  if (logo && s) { const at = y; enter(ctx, f, 0, () => drawLogo(ctx, logo, (WIDTH - s.w) / 2, at, s)); y += s.h + 60; }
  const titleY = y; enter(ctx, f, 4, () => drawBlock(ctx, title, WIDTH / 2, titleY, t.text, "center")); y += title.height;
  if (cta) {
    y += 56;
    const at = y, w = cta.width + 96;
    enter(ctx, f, 12, () => { ctx.fillStyle = t.accent; ctx.beginPath(); ctx.roundRect((WIDTH - w) / 2, at, w, pill, 16); ctx.fill(); drawBlock(ctx, cta, WIDTH / 2, at + 28, t.onAccent, "center"); });
    y += pill;
  }
  if (site) { const at = y + 40; enter(ctx, f, 18, () => drawBlock(ctx, site, WIDTH / 2, at, t.muted, "center")); }
}

// Scene overlays ------------------------------------------------------------------------------

/** Dims everything but the user's focus area and outlines it. The area itself is untouched. */
export function drawHighlight(ctx: SKRSContext2D, region: Rect, view: View, alpha: number, t: Theme) {
  const r = project(region, view), pad = 6;
  const x = r.x - pad, y = r.y - pad, w = r.width + pad * 2, h = r.height + pad * 2;
  ctx.save(); ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(8,10,14,0.24)";
  ctx.beginPath(); ctx.rect(0, 0, WIDTH, HEIGHT); ctx.roundRect(x, y, w, h, 14); ctx.fill("evenodd");
  ctx.lineWidth = 5; ctx.strokeStyle = t.accent; ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.stroke();
  ctx.restore();
}

export interface PlacedText { box: PlacedBox; block: Block }
const PAD = { x: 28, y: 18, bar: 8 };
export function placeCaptions(scene: number, cues: Cue[], shots: Shot[], sceneStart: number): PlacedText[] {
  return cues.map((cue) => {
    const from = Math.round((cue.startMs / 1000) * FPS), to = Math.round((cue.endMs / 1000) * FPS);
    const busy = focusRects(shots, from - sceneStart, to - sceneStart);
    const [bottom, top] = (["bottom", "top"] as const).map((p) => { const b = captionBox(cue, p); return { ...b, hit: busy.reduce((n, r) => Math.max(n, overlaps(r, b.rect)), 0) }; }) as [ReturnType<typeof captionBox> & { hit: number }, ReturnType<typeof captionBox> & { hit: number }];
    const use = bottom.hit <= top.hit ? bottom : top;
    return { block: use.block, box: { what: "caption", scene, text: cue.lines.join(" "), fromFrame: from, toFrame: to, rect: use.rect, coversFocus: use.hit > 0, hadChoice: Math.min(bottom.hit, top.hit) === 0 } };
  });
}
/** Short labels take turns, each up long enough to read, in the first corner that covers nothing important. */
export function placeLabels(scene: number, s: CompositionScene, shots: Shot[], sceneStart: number, captions: PlacedText[]): PlacedText[] {
  if (!s.labels.length) return [];
  const read = s.labels.map((l) => Math.round((readingMs(l) / 1000) * FPS));
  const turns = s.frames - 12 >= read.reduce((a, b) => a + b, 0) ? s.labels.map((l) => [l]) : [s.labels];
  const slot = Math.floor((s.frames - 12) / turns.length);
  return turns.map((group, i) => {
    const from = 12 + i * slot, to = Math.min(s.frames, from + Math.min(slot, group.length > 1 ? slot : read[i]! + 15));
    const block = fit(group.join("\n"), { weight: "Bold", sizes: [38], maxWidth: 760, maxLines: 9 });
    if (group.length > 1) {
      const each = group.map((g) => fit(g, { weight: "Bold", sizes: [34], maxWidth: 760, maxLines: 2 }));
      Object.assign(block, { px: 34, font: each[0]!.font, lineHeight: 44, lines: each.flatMap((b) => b.lines), width: Math.max(...each.map((b) => b.width)) });
      block.height = block.lines.length * block.lineHeight;
    }
    const width = block.width + PAD.x * 2 + PAD.bar, height = block.height + PAD.y * 2;
    const right = WIDTH - SAFE - width, busy = focusRects(shots, from, to);
    const near = captions.filter((c) => c.box.fromFrame - sceneStart < to && c.box.toFrame - sceneStart > from).map((c) => c.box.rect);
    // Bottom labels sit just above whatever captions share the screen with them, top labels just below.
    const low = Math.min(HEIGHT - SAFE, ...near.filter((r) => r.y > HEIGHT / 2).map((r) => r.y - 20)) - height;
    const high = Math.max(SAFE, ...near.filter((r) => r.y <= HEIGHT / 2).map((r) => r.y + r.height + 20));
    const options = ([[SAFE, low], [right, low], [SAFE, high], [right, high]] as const).map(([x, y]) => {
      const rect = { x, y, width, height };
      return { rect, focus: busy.reduce((n, r) => Math.max(n, overlaps(r, rect)), 0) };
    });
    const best = options.reduce((a, b) => (b.focus < a.focus ? b : a));
    return { block, box: { what: "label", scene, text: group.join(" / "), fromFrame: sceneStart + from, toFrame: sceneStart + to, rect: best.rect, coversFocus: best.focus > 0, hadChoice: options.some((o) => o.focus === 0) } };
  });
}
export function drawPlaced(ctx: SKRSContext2D, p: PlacedText, f: number, t: Theme) {
  const { rect: r } = p.box, label = p.box.what === "label";
  const a = label ? Math.min(out((f - p.box.fromFrame) / 10), clamp01((p.box.toFrame - f) / 8)) : Math.min(1, (f - p.box.fromFrame + 1) / 3);
  if (a <= 0) return;
  ctx.save(); ctx.globalAlpha = a;
  if (label) {
    ctx.shadowColor = "rgba(0,0,0,0.3)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
    ctx.fillStyle = t.background; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.width, r.height, 12); ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.save(); ctx.clip(); ctx.fillStyle = t.accent; ctx.fillRect(r.x, r.y, PAD.bar, r.height); ctx.restore();
    ctx.strokeStyle = mix(t.background, t.text, 0.18); ctx.lineWidth = 1.5; ctx.stroke();
    drawBlock(ctx, p.block, r.x + PAD.bar + PAD.x, r.y + PAD.y, t.text);
  } else {
    ctx.fillStyle = "rgba(11,13,16,0.9)"; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.width, r.height, 12); ctx.fill();
    drawBlock(ctx, p.block, WIDTH / 2, r.y + (r.height - p.block.height) / 2, "#ffffff", "center");
  }
  ctx.restore();
}

/** Drawn only from recorded pointer events. Guided footage has none, so nothing is drawn. */
export function drawPointer(ctx: SKRSContext2D, events: TimelineEvent[], atMs: number, v: View) {
  const hits = events.flatMap((e) => (e.type === "action" && e.point && ["click", "fill", "select"].includes(e.kind) ? [{ t: e.startMs, click: e.kind === "click", ...e.point }] : []));
  if (!hits.length) return;
  const next = hits.findIndex((h) => h.t > atMs), a = hits[next < 0 ? hits.length - 1 : Math.max(0, next - 1)]!, b = next < 0 ? a : hits[next]!;
  const t = b === a ? 1 : clamp01((atMs - Math.max(a.t, b.t - 600)) / Math.max(1, b.t - Math.max(a.t, b.t - 600)));
  const k = t * t * (3 - 2 * t);
  const p = project({ x: (a.x + (b.x - a.x) * k) / WIDTH, y: (a.y + (b.y - a.y) * k) / HEIGHT, width: 0, height: 0 }, v);
  const ring = hits.find((h) => h.click && atMs >= h.t && atMs - h.t < 450);
  ctx.save(); ctx.translate(p.x, p.y);
  if (ring) { const r = (atMs - ring.t) / 450; ctx.globalAlpha = 1 - r; ctx.lineWidth = 5; ctx.strokeStyle = "#ffffff"; ctx.beginPath(); ctx.arc(0, 0, 14 + r * 40, 0, Math.PI * 2); ctx.stroke(); ctx.strokeStyle = "#0b0d10"; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1; }
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 34); ctx.lineTo(8.5, 26.5); ctx.lineTo(14, 39); ctx.lineTo(20, 36.5); ctx.lineTo(14.5, 24); ctx.lineTo(25, 24); ctx.closePath();
  ctx.fillStyle = "#0b0d10"; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ffffff"; ctx.stroke();
  ctx.restore();
}
