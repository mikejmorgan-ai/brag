import { createCanvas, type Canvas, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import type { TimelineEvent } from "@brag/contracts";
import { FPS, readingMs, type VideoText } from "@brag/contracts/rules";
import { captionBox } from "./captions.ts";
import { focusRects, overlaps, project, type Shot, type View } from "./camera.ts";
import { drawBlock, fit, type Block } from "./text.ts";
import { contrast, mix, shiftHue, type Theme } from "./theme.ts";
import { BAR, CONTENT, HEIGHT, LANE, RADIUS, SAFE, WIDTH, type CompositionScene, type Cue, type PlacedBox, type Rect, type Word } from "./types.ts";

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const out = (t: number) => 1 - (1 - clamp01(t)) ** 3;
/** Fades and lifts an element in, starting at a frame. */
function enter(ctx: SKRSContext2D, f: number, at: number, draw: () => void) {
  const t = out((f - at) / 12);
  if (t <= 0) return;
  ctx.save(); ctx.globalAlpha *= t; ctx.translate(0, (1 - t) * 30); draw(); ctx.restore();
}

export interface LogoArt { image: Image; plate: string | null }
const LEFT = 180, TEXT_WIDTH = WIDTH - LEFT * 2;
function logoSize(logo: LogoArt, maxW: number, maxH: number) { const k = Math.min(maxW / logo.image.width, maxH / logo.image.height); return { w: logo.image.width * k, h: logo.image.height * k }; }
function drawLogo(ctx: SKRSContext2D, logo: LogoArt, x: number, y: number, s: { w: number; h: number }) {
  if (logo.plate) { ctx.fillStyle = logo.plate; ctx.beginPath(); ctx.roundRect(x - 20, y - 20, s.w + 40, s.h + 40, 18); ctx.fill(); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(logo.image, x, y, s.w, s.h);
}

const small = createCanvas(480, 270);
/** How far the gradient may lean toward a color before text on it gets hard to read. */
function lean(t: Theme, color: string) { for (let k = 0.5; k > 0; k -= 0.05) { const c = mix(t.background, color, k); if (contrast(t.text, c) >= 4.5) return c; } return t.background; }
/** Slow pools of the brand's color. `f` counts from the start of the video, so nothing jumps between scenes. */
export function drawGround(ctx: SKRSContext2D, f: number, t: Theme) {
  const x = small.getContext("2d"), s = f / FPS;
  x.fillStyle = t.background; x.fillRect(0, 0, 480, 270);
  for (const [color, cx, cy, r, speed, turn] of [[lean(t, t.accent), 70, 40, 270, 0.42, 0], [lean(t, shiftHue(t.accent, 48)), 430, 90, 240, 0.33, 2], [lean(t, shiftHue(t.accent, -36)), 250, 285, 230, 0.5, 4]] as const) {
    const px = cx + Math.sin(s * speed + turn) * 46, py = cy + Math.cos(s * speed * 0.8 + turn) * 30, g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, color); g.addColorStop(1, `${t.background}00`);
    x.fillStyle = g; x.fillRect(0, 0, 480, 270);
  }
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, WIDTH, HEIGHT);
}
/** The window around the recording and its shadow, drawn once per video. */
export function windowArt(t: Theme, site: string): Canvas {
  const c = createCanvas(WIDTH, HEIGHT), x = c.getContext("2d"), top = CONTENT.y - BAR, h = CONTENT.height + BAR;
  const bar = t.light ? "#eceef2" : mix(t.background, "#ffffff", 0.1);
  for (const [blur, y, a] of [[90, 34, 0.42], [24, 8, 0.26]] as const) {
    x.save(); x.shadowColor = `rgba(0,0,0,${t.light ? a * 0.55 : a})`; x.shadowBlur = blur; x.shadowOffsetY = y;
    x.fillStyle = bar; x.beginPath(); x.roundRect(CONTENT.x, top, CONTENT.width, h, RADIUS); x.fill(); x.restore();
  }
  ["#ff5f57", "#febc2e", "#28c840"].forEach((color, i) => { x.fillStyle = color; x.beginPath(); x.arc(CONTENT.x + 24 + i * 21, top + BAR / 2, 6, 0, 7); x.fill(); });
  if (site) {
    const b = fit(site, { weight: "Medium", sizes: [17], maxWidth: 700, maxLines: 1, leading: 1.3 }), on = t.light ? "#4a5160" : mix(bar, "#ffffff", 0.68);
    x.fillStyle = t.light ? "#ffffff" : mix(bar, "#000000", 0.22); x.beginPath(); x.roundRect(WIDTH / 2 - 210, top + 6, 420, BAR - 12, 8); x.fill();
    drawBlock(x, { ...b, lines: b.lines.slice(0, 1) }, WIDTH / 2, top + BAR / 2 - b.lineHeight / 2, on, "center");
  }
  return c;
}
/** Limits drawing to the picture inside the window. */
export function clipToWindow(ctx: SKRSContext2D, draw: () => void) {
  ctx.save(); ctx.beginPath(); ctx.roundRect(CONTENT.x, CONTENT.y, CONTENT.width, CONTENT.height, [0, 0, RADIUS, RADIUS]); ctx.clip(); draw(); ctx.restore();
}

export function drawOpening(ctx: SKRSContext2D, f: number, t: Theme, text: VideoText, logo: LogoArt | null) {
  drawGround(ctx, f, t);
  const title = fit(text.opening, { weight: "Bold", sizes: [116, 100, 86, 74, 62], maxWidth: TEXT_WIDTH, maxLines: 3, leading: 1.12 });
  const site = text.site && fit(text.site, { weight: "Medium", sizes: [36, 30, 26], maxWidth: TEXT_WIDTH, maxLines: 1 });
  const s = logo && logoSize(logo, 420, 120);
  const height = (s ? s.h + 64 : 0) + 8 + 40 + title.height + (site ? 32 + site.height : 0);
  let y = (HEIGHT - height) / 2;
  if (logo && s) { const at = y; enter(ctx, f, 0, () => drawLogo(ctx, logo, LEFT + (logo.plate ? 20 : 0), at, s)); y += s.h + 64; }
  ctx.fillStyle = t.accent; ctx.fillRect(LEFT, y, 120 * out((f - 3) / 20), 8); y += 48;
  const titleY = y; enter(ctx, f, 3, () => drawBlock(ctx, title, LEFT, titleY, t.text));
  if (site) enter(ctx, f, 8, () => drawBlock(ctx, site, LEFT, titleY + title.height + 32, t.muted));
  drawDisclosure(ctx, f, t, text);
}

/** `start` is the frame of the video this card begins on. */
export function drawEnding(ctx: SKRSContext2D, f: number, t: Theme, text: VideoText, logo: LogoArt | null, start = 0) {
  drawGround(ctx, start + f, t);
  const title = fit(text.closing, { weight: "Bold", sizes: [96, 84, 72, 62], maxWidth: TEXT_WIDTH, maxLines: 3, leading: 1.14 });
  const cta = text.callToAction && fit(text.callToAction, { weight: "Bold", sizes: [48, 42, 36, 32], maxWidth: 1200, maxLines: 2 });
  const address = text.link || text.site;
  const site = address && fit(address, { weight: "Medium", sizes: [38, 32, 26], maxWidth: TEXT_WIDTH, maxLines: 1 });
  const s = logo && logoSize(logo, 340, 100);
  const pill = cta ? cta.height + 56 : 0;
  const height = (s ? s.h + 60 : 0) + title.height + (cta ? 56 + pill : 0) + (site ? 40 + site.height : 0);
  let y = (HEIGHT - height) / 2;
  if (logo && s) { const at = y; enter(ctx, f, 0, () => drawLogo(ctx, logo, (WIDTH - s.w) / 2, at, s)); y += s.h + 60; }
  const titleY = y; enter(ctx, f, 4, () => drawBlock(ctx, title, WIDTH / 2, titleY, t.text, "center")); y += title.height;
  if (cta) {
    y += 56;
    const at = y, w = cta.width + 96;
    enter(ctx, f, 8, () => { ctx.fillStyle = t.accent; ctx.beginPath(); ctx.roundRect((WIDTH - w) / 2, at, w, pill, 16); ctx.fill(); drawBlock(ctx, cta, WIDTH / 2, at + 28, t.onAccent, "center"); });
    y += pill;
  }
  if (site) { const at = y + 40; enter(ctx, f, 12, () => drawBlock(ctx, site, WIDTH / 2, at, t.muted, "center")); }
  drawDisclosure(ctx, f, t, text);
}

/** Says plainly, on both cards, that the customer in a conversation is simulated. */
function drawDisclosure(ctx: SKRSContext2D, f: number, t: Theme, text: VideoText) {
  if (!text.disclosure) return;
  const b = fit(text.disclosure, { weight: "Medium", sizes: [28], maxWidth: TEXT_WIDTH, maxLines: 1 });
  enter(ctx, f, 8, () => drawBlock(ctx, b, WIDTH / 2, HEIGHT - SAFE - b.height, t.muted, "center"));
}

// Scene overlays ------------------------------------------------------------------------------

/** Dims everything but the user's focus area and outlines it. The area itself is untouched. */
export function drawHighlight(ctx: SKRSContext2D, region: Rect, view: View, alpha: number, t: Theme) {
  const r = project(region, view), pad = 5;
  const x = r.x - pad, y = r.y - pad, w = r.width + pad * 2, h = r.height + pad * 2;
  ctx.save(); ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(8,10,14,0.2)";
  ctx.beginPath(); ctx.rect(0, 0, WIDTH, HEIGHT); ctx.roundRect(x, y, w, h, 14); ctx.fill("evenodd");
  ctx.lineWidth = 3.5; ctx.strokeStyle = t.accent; ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.stroke();
  ctx.restore();
}

export interface PlacedText { box: PlacedBox; block: Block; words?: Word[] }
const PAD = { x: 22, y: 11, dot: 24 }, INSET = 24;
export function placeCaptions(scene: number, cues: Cue[], shots: Shot[], sceneStart: number): PlacedText[] {
  return cues.map((cue) => {
    const from = Math.round((cue.startMs / 1000) * FPS), to = Math.round((cue.endMs / 1000) * FPS);
    const busy = focusRects(shots, from - sceneStart, to - sceneStart);
    const [bottom, top] = (["bottom", "top"] as const).map((p) => { const b = captionBox(cue, p); return { ...b, hit: busy.reduce((n, r) => Math.max(n, overlaps(r, b.rect)), 0) }; }) as [ReturnType<typeof captionBox> & { hit: number }, ReturnType<typeof captionBox> & { hit: number }];
    const use = bottom.hit <= top.hit ? bottom : top;
    return { block: use.block, words: cue.words, box: { what: "caption", scene, text: cue.lines.join(" "), fromFrame: from, toFrame: to, rect: use.rect, coversFocus: use.hit > 0, hadChoice: Math.min(bottom.hit, top.hit) === 0 } };
  });
}
/**
 * Short labels take turns, each up long enough to read. With no captions to share it with, they use the line under
 * the window. Otherwise they are small tags in the first corner that covers nothing important.
 */
export function placeLabels(scene: number, s: CompositionScene, shots: Shot[], sceneStart: number, captions: PlacedText[]): PlacedText[] {
  if (!s.labels.length) return [];
  const under = !captions.length, first = 6, room = s.frames - first;
  const read = s.labels.map((l) => Math.round((readingMs(l, 1200) / 1000) * FPS)), wanted = read.reduce((a, b) => a + b, 0);
  let at = first;
  return s.labels.map((label, i) => {
    // Too little time for all of them shortens each by the same share. Spare time is shared only under the window.
    const share = Math.floor((read[i]! / wanted) * room), from = at, to = i === s.labels.length - 1 && under ? s.frames : Math.min(s.frames, from + (under ? share : Math.min(share, read[i]! + 12)));
    at += share;
    const block = under ? fit(label, { weight: "Bold", sizes: [46, 40, 34, 28], maxWidth: 1480, maxLines: 1, leading: 1.3 }) : fit(label, { weight: "Bold", sizes: [28], maxWidth: 620, maxLines: 3, leading: 1.25 });
    const box = { what: "label" as const, scene, text: label, fromFrame: sceneStart + from, toFrame: sceneStart + Math.max(from + 1, to) };
    if (under) {
      const width = block.width + 28, height = block.height + 8;
      return { block, box: { ...box, rect: { x: Math.round((WIDTH - width) / 2), y: Math.min(HEIGHT - SAFE - height, LANE.y + (LANE.height - height) / 2), width, height }, coversFocus: false, hadChoice: true } };
    }
    const width = block.width + PAD.x * 2 + PAD.dot, height = block.height + PAD.y * 2, busy = focusRects(shots, from, to);
    const left = CONTENT.x + INSET, right = CONTENT.x + CONTENT.width - INSET - width, high = CONTENT.y + INSET, low = CONTENT.y + CONTENT.height - INSET - height;
    const options = ([[right, high], [left, high], [right, low], [left, low]] as const).map(([x, y]) => { const rect = { x, y, width, height }; return { rect, focus: busy.reduce((n, r) => Math.max(n, overlaps(r, rect)), 0) }; });
    const best = options.reduce((a, b) => (b.focus < a.focus ? b : a));
    return { block, box: { ...box, rect: best.rect, coversFocus: best.focus > 0, hadChoice: options.some((o) => o.focus === 0) } };
  });
}
/** How long the early call to action stays up, at the end of its scene. */
const CTA_MS = 3500;
/** A tag in the corner of the window that covers the least, so the viewer can act as soon as they've seen the result. */
export function placeCta(scene: number, s: CompositionScene, text: VideoText, shots: Shot[], sceneStart: number, taken: PlacedText[]): PlacedText[] {
  if (!s.cta || !text.callToAction) return [];
  const address = text.link || text.site;
  const ask = fit(text.callToAction, { weight: "Bold", sizes: [30, 26, 22], maxWidth: 640, maxLines: 3, leading: 1.3 });
  const where = address ? fit(address, { weight: "Bold", sizes: [ask.px], maxWidth: 640, maxLines: 1, leading: 1.3 }) : null;
  const block: Block = where ? { ...ask, lines: [...ask.lines, ...where.lines], width: Math.max(ask.width, where.width), height: ask.height + where.height } : ask;
  const from = Math.max(6, s.frames - Math.round((CTA_MS / 1000) * FPS)), to = s.frames;
  const width = block.width + PAD.x * 2, height = block.height + PAD.y * 2, busy = focusRects(shots, from, to);
  const left = CONTENT.x + INSET, right = CONTENT.x + CONTENT.width - INSET - width, high = CONTENT.y + INSET, low = CONTENT.y + CONTENT.height - INSET - height;
  const now = taken.filter((p) => p.box.fromFrame < sceneStart + to && sceneStart + from < p.box.toFrame);
  const options = ([[right, low], [left, low], [right, high], [left, high]] as const).map(([x, y]) => {
    const rect = { x, y, width, height };
    return { rect, focus: busy.reduce((n, r) => Math.max(n, overlaps(r, rect)), 0), hits: now.reduce((n, p) => n + overlaps(p.box.rect, rect), 0) };
  });
  // Never on top of other text; among the free corners, the one covering the least of the focus area.
  const free = options.filter((o) => o.hits === 0);
  if (!free.length || from >= to) return [];
  const best = free.reduce((a, b) => (b.focus < a.focus ? b : a));
  return [{ block, box: { what: "cta", scene, text: text.callToAction, fromFrame: sceneStart + from, toFrame: sceneStart + to, rect: best.rect, coversFocus: best.focus > 0, hadChoice: free.some((o) => o.focus === 0) } }];
}
export function drawPlaced(ctx: SKRSContext2D, p: PlacedText, f: number, t: Theme) {
  const { rect: r } = p.box, under = p.box.what === "caption" || r.y >= LANE.y - 40;
  const t0 = out((f - p.box.fromFrame + 1) / 6), a = Math.min(t0, clamp01((p.box.toFrame - f) / 4));
  if (a <= 0) return;
  ctx.save();
  if (p.box.what === "cta") {
    ctx.globalAlpha = a; ctx.translate(0, (1 - t0) * 14);
    ctx.shadowColor = "rgba(0,0,0,0.3)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = t.accent; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.width, r.height, 18); ctx.fill();
    ctx.shadowColor = "transparent";
    drawBlock(ctx, p.block, r.x + PAD.x, r.y + PAD.y, t.onAccent);
  } else if (!under) {
    ctx.globalAlpha = a; ctx.translate(0, (1 - t0) * 14);
    ctx.shadowColor = "rgba(0,0,0,0.28)"; ctx.shadowBlur = 22; ctx.shadowOffsetY = 6;
    ctx.fillStyle = t.background; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.width, r.height, Math.min(r.height / 2, 24)); ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = t.accent; ctx.beginPath(); ctx.arc(r.x + PAD.x + 6, r.y + r.height / 2, 6, 0, 7); ctx.fill();
    drawBlock(ctx, p.block, r.x + PAD.x + PAD.dot, r.y + PAD.y, t.text);
  } else if (p.words && p.block.lines.length === 1) {
    // Each word pops in when it's said, at the time the voice provider gave for it.
    ctx.font = p.block.font; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = t.text;
    const gap = ctx.measureText(" ").width, base = r.y + (r.height - p.block.height) / 2 + p.block.lineHeight / 2 + p.block.px * 0.36;
    let x = WIDTH / 2 - p.block.width / 2;
    for (const w of p.words) {
      const k = out((f - (w.startMs / 1000) * FPS + 2) / 5), width = ctx.measureText(w.text).width;
      if (k > 0) { ctx.globalAlpha = Math.min(k, clamp01((p.box.toFrame - f) / 3)); ctx.fillText(w.text, x, base + (1 - k) * 16); }
      x += width + gap;
    }
  } else {
    ctx.globalAlpha = a; ctx.translate(0, (1 - t0) * 16);
    drawBlock(ctx, p.block, WIDTH / 2, r.y + (r.height - p.block.height) / 2, t.text, "center");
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
  const p = project({ x: (a.x + (b.x - a.x) * k) / 1920, y: (a.y + (b.y - a.y) * k) / 1080, width: 0, height: 0 }, v);
  const ring = hits.find((h) => h.click && atMs >= h.t && atMs - h.t < 450);
  ctx.save(); ctx.translate(p.x, p.y);
  if (ring) { const r = (atMs - ring.t) / 450; ctx.globalAlpha = 1 - r; ctx.lineWidth = 5; ctx.strokeStyle = "#ffffff"; ctx.beginPath(); ctx.arc(0, 0, 14 + r * 40, 0, Math.PI * 2); ctx.stroke(); ctx.strokeStyle = "#0b0d10"; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1; }
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 34); ctx.lineTo(8.5, 26.5); ctx.lineTo(14, 39); ctx.lineTo(20, 36.5); ctx.lineTo(14.5, 24); ctx.lineTo(25, 24); ctx.closePath();
  ctx.fillStyle = "#0b0d10"; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ffffff"; ctx.stroke();
  ctx.restore();
}
