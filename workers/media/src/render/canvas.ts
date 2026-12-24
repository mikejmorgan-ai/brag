import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, ImageData, loadImage, type Canvas, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { JobError, type Box } from "@brag/contracts";
import { grayFrames, SAFE_INPUT, start, type Child, type Grid } from "../ffmpeg.ts";
import { buildAudio } from "./audio.ts";
import { viewAt } from "./camera.ts";
import { captionProblems, placeCues, type PlacedCue } from "./captions.ts";
import { CAPTION, clamp, ease, FRAME, LABEL, overlap, toScreen, VIDEO } from "./layout.ts";
import { LIMITS, type PlannedScene, type Rendered, type Renderer } from "./renderer.ts";
import { readingMs, srcAt } from "./timing.ts";

const font = (f: string) => fileURLToPath(new URL(`../../assets/fonts/${f}`, import.meta.url));
GlobalFonts.registerFromPath(font("hanken-grotesk-latin-wght-normal.woff2"), "Brag Video");
GlobalFonts.registerFromPath(font("hanken-grotesk-latin-ext-wght-normal.woff2"), "Brag Video Ext");
const type = (weight: number, size: number) => `${weight} ${size}px "Brag Video", "Brag Video Ext", "Noto Sans", sans-serif`;

const { width: W, height: H, fps: FPS } = VIDEO;
const FRAME_BYTES = W * H * 4, FADE = 300;
const frames = (ms: number) => Math.round((ms / 1000) * FPS);

// Color ------------------------------------------------------------------------------------

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const luminance = (c: readonly number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const alpha = (h: string, a: number) => `rgba(${rgb(h).join(",")},${a})`;
const onto = (bg: string) => (contrast(luminance(rgb(bg)), 1) >= contrast(luminance(rgb(bg)), 0.005) ? "#FFFFFF" : "#101418");
/** The brand's own color where it can be read, otherwise black or white. */
export const readable = (color: string, bg: string, min = 4.5) => (contrast(luminance(rgb(color)), luminance(rgb(bg))) >= min ? color : onto(bg));

// Drawing ------------------------------------------------------------------------------------

function fitLines(c: SKRSContext2D, text: string, weight: number, sizes: readonly number[], maxWidth: number, maxLines: number) {
  for (const size of sizes) {
    c.font = type(weight, size);
    const lines: string[] = [];
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const last = lines.at(-1);
      if (last !== undefined && c.measureText(`${last} ${word}`).width <= maxWidth) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
    }
    // Even out two lines so the second isn't a single word.
    if (lines.length === 2) {
      const words = lines.join(" ").split(" ");
      let best = Infinity;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(" "), b = words.slice(i).join(" "), wa = c.measureText(a).width, wb = c.measureText(b).width;
        if (Math.max(wa, wb) <= maxWidth && Math.max(wa, wb) < best) { best = Math.max(wa, wb); lines[0] = a; lines[1] = b; }
      }
    }
    if ((lines.length <= maxLines && lines.every((l) => c.measureText(l).width <= maxWidth)) || size === sizes.at(-1)) return { size, lines: lines.slice(0, maxLines) };
  }
  return { size: sizes.at(-1)!, lines: [] };
}

interface Logo { image: Image; width: number; height: number; plate: string | null }
async function prepareLogo(bytes: Uint8Array, background: string): Promise<Logo> {
  const image = await loadImage(Buffer.from(bytes)).catch(() => null);
  if (!image || !image.width || !image.height || image.width * image.height > 40_000_000) throw new JobError("logo_unreadable", "The brand kit's logo couldn't be read. Upload it again.");
  const k = Math.min(440 / image.width, 132 / image.height), width = image.width * k, height = image.height * k;
  // Measure the logo's own colors: a dark logo on a dark background gets a plain plate behind it.
  const c = createCanvas(64, 64), x = c.getContext("2d");
  x.drawImage(image, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 128) { sum += luminance([d[i]!, d[i + 1]!, d[i + 2]!]); n++; }
  const mean = n ? sum / n : 1;
  return { image, width, height, plate: n && contrast(mean, luminance(rgb(background))) < 1.9 ? (mean > 0.35 ? "#101418" : "#FFFFFF") : null };
}
function drawLogo(c: SKRSContext2D, logo: Logo, x: number, y: number) {
  const pad = logo.plate ? 22 : 0;
  if (logo.plate) { c.fillStyle = logo.plate; c.beginPath(); c.roundRect(x, y, logo.width + pad * 2, logo.height + pad * 2, 16); c.fill(); }
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
  c.drawImage(logo.image, x + pad, y + pad, logo.width, logo.height);
  return logo.height + pad * 2;
}

/** Fades in with a short rise, fades out in place. */
const appear = (ms: number, from: number, to: number, rise = 14) => {
  const a = clamp((ms - from) / 450, 0, 1), b = clamp((to - ms) / FADE, 0, 1);
  return { alpha: ease(a) * ease(b), dy: (1 - ease(a)) * rise };
};

// Labels -----------------------------------------------------------------------------------------

interface PlacedLabel { text: string; startMs: number; endMs: number; box: Box }
/** Gives each label its own time, then the corner of the recording with the least in it and no focus area. */
function placeLabels(c: SKRSContext2D, s: PlannedScene, frame: Box, look: Grid | null): PlacedLabel[] {
  const slot = s.timing.durationMs / Math.max(1, s.onScreenText.length);
  c.font = type(LABEL.weight, LABEL.font);
  return s.onScreenText.map((text, i) => {
    const startMs = i * slot + 500, endMs = Math.min(startMs + Math.max(readingMs(text), 3600), (i + 1) * slot - 150);
    const width = Math.min(frame.width - LABEL.inset * 2, Math.ceil(c.measureText(text).width) + LABEL.padX * 2 + LABEL.bar), { height, inset } = LABEL;
    const left = frame.x + inset, right = frame.x + frame.width - inset - width, top = frame.y + inset, bottom = frame.y + frame.height - inset - height;
    const corners: Box[] = [{ x: left, y: bottom, width, height }, { x: right, y: bottom, width, height }, { x: right, y: top, width, height }, { x: left, y: top, width, height }];
    const cost = (b: Box) => [0.1, 0.5, 0.9].reduce((t, k) => {
      const ms = startMs + (endMs - startMs) * k, view = viewAt(s.camera.moves, ms);
      const covered = s.camera.focus.filter((f) => ms >= f.startMs - 400 && ms <= f.endMs).reduce((n, f) => n + overlap(toScreen(f.box, view, frame), b), 0);
      return t + covered + (look ? detail(look, Math.min(look.frames - 1, Math.floor((srcAt(s.timing, ms) / 1000) * LOOK_FPS)), {
        x: view.x + ((b.x - frame.x) / frame.width) * view.width, y: view.y + ((b.y - frame.y) / frame.height) * view.height, width: (b.width / frame.width) * view.width, height: (b.height / frame.height) * view.height }) : 0);
    }, 0);
    // Earlier corners win ties: bottom left is where a caption-style label is expected.
    const best = corners.map((b, j) => ({ b, cost: cost(b) + j * 40 })).sort((a, b) => a.cost - b.cost)[0]!.b;
    return { text, startMs, endMs, box: best };
  });
}
const LOOK_FPS = 2;
/** How much is drawn in a part of the picture: the sum of brightness steps between neighbors. */
function detail(g: Grid, frame: number, b: Box): number {
  const px = g.at(Math.max(0, frame)); let n = 0;
  const x0 = Math.max(0, Math.floor(b.x * g.width)), x1 = Math.min(g.width - 1, Math.ceil((b.x + b.width) * g.width)), y0 = Math.max(0, Math.floor(b.y * g.height)), y1 = Math.min(g.height, Math.ceil((b.y + b.height) * g.height));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += Math.abs(px[y * g.width + x]! - px[y * g.width + x + 1]!);
  return n;
}

// Footage -----------------------------------------------------------------------------------------

/** Reads decoded frames in order. Only moves forward, and never holds more than two frames. */
class Footage {
  #child: Child; #signal: AbortSignal; #reader: AsyncIterator<Buffer>; #rest: Buffer | null = null;
  #index = -1; #buffers = [Buffer.allocUnsafe(FRAME_BYTES), Buffer.allocUnsafe(FRAME_BYTES)] as [Buffer, Buffer]; #on = 0;
  /** Changes only when the picture does, so an unchanged frame needn't be drawn again. */
  version = 0;
  constructor(file: string, firstFrame: number, signal: AbortSignal) {
    this.#child = start("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-i", file, "-an", "-vf", `trim=start_frame=${firstFrame},setpts=PTS-STARTPTS,scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=full_chroma_int+bicubic,format=rgba`, "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"], signal);
    this.#signal = signal;
    this.#reader = this.#child.process.stdout!.iterator({ destroyOnReturn: true });
  }
  async #fill(into: Buffer): Promise<boolean> {
    let n = 0;
    while (n < FRAME_BYTES) {
      let chunk = this.#rest; this.#rest = null;
      if (!chunk) { const r = await this.#reader.next(); if (r.done) return false; chunk = r.value; }
      const take = Math.min(chunk.length, FRAME_BYTES - n);
      chunk.copy(into, n, 0, take); n += take;
      if (take < chunk.length) this.#rest = chunk.subarray(take);
    }
    return true;
  }
  /** Frame `n` counted from the first one read. Returns the last frame once the recording ends. */
  async at(n: number): Promise<Buffer> {
    while (this.#index < n) {
      const next = this.#on ^ 1;
      if (!(await this.#fill(this.#buffers[next]!))) {
        this.#signal.throwIfAborted();
        if (this.#index < 0 || n - this.#index > 3) throw new JobError("recording_short", "A recording ended sooner than expected. Record that scene again.");
        break;
      }
      if (this.#index < 0 || !this.#buffers[next]!.equals(this.#buffers[this.#on]!)) this.version++;
      this.#on = next; this.#index++;
    }
    return this.#buffers[this.#on]!;
  }
  async close() { this.#child.stop(); await this.#child.done.catch(() => {}); }
}

// Renderer -----------------------------------------------------------------------------------------

export const canvasRenderer: Renderer = {
  id: "canvas-1",
  async render(plan, { dir, signal, onStage }) {
    const { look } = plan, frame: Box = plan.silent ? FRAME.silent : FRAME.narrated;
    const text = readable(look.text, look.background), accent = readable(look.accent, look.background, 1.6);
    const logo = look.logo ? await prepareLogo(look.logo, look.background) : null;
    const canvas = createCanvas(W, H), c = canvas.getContext("2d");
    const film = createCanvas(W, H), f = film.getContext("2d");
    const before = createCanvas(frame.width, frame.height), b = before.getContext("2d");

    // Everything below is counted in whole frames, so picture, captions and audio share one clock.
    const headline = look.openingLine || plan.title, under = look.openingLine && plan.title !== look.openingLine ? plan.title : "";
    const closing = look.closingLine || look.name || plan.title;
    const openingN = frames(clamp(readingMs(`${headline} ${under}`), 2400, 3400)), endingN = frames(clamp(readingMs(`${closing} ${plan.callToAction} ${plan.address}`) + 700, 3200, 5000));
    const scenes = plan.scenes.map((s) => ({ s, n: frames(s.timing.durationMs), startN: 0 }));
    let at = openingN; for (const x of scenes) { x.startN = at; at += x.n; }
    const total = at + endingN, durationMs = (total / FPS) * 1000, startMs = (x: { startN: number }) => (x.startN / FPS) * 1000;
    if (durationMs > LIMITS.totalMs) throw new JobError("too_long", "The finished video would be longer than three minutes. Trim or remove a scene.");

    c.font = type(CAPTION.weight, CAPTION.font);
    const measure = (t: string) => { c.font = type(CAPTION.weight, CAPTION.font); return Math.min(CAPTION.maxWidth, c.measureText(t).width); };
    const placed: PlacedCue[][] = scenes.map(({ s }) => placeCues(s.cues, measure));
    const cues = scenes.flatMap((x, i) => placed[i]!.map((q) => ({ ...q, startMs: Math.round(q.startMs + startMs(x)), endMs: Math.round(q.endMs + startMs(x)) })));

    const labels: PlacedLabel[][] = [];
    for (const { s } of scenes) labels.push(s.onScreenText.length ? placeLabels(c, s, frame, await grayFrames(s.footage, LOOK_FPS, signal)) : []);

    const clips = scenes.flatMap((x) => (x.s.narration ? [{ file: x.s.narration, atMs: startMs(x) + x.s.timing.narrationStartMs }] : []));
    if (clips.length) await onStage?.("Leveling the narration");
    const audio = clips.length ? await buildAudio(clips, durationMs, dir, signal) : null;
    await onStage?.("Putting the picture together");

    const file = `${dir}/video.mp4`;
    const encoder = start("ffmpeg", ["-v", "error", "-protocol_whitelist", "file,pipe", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "pipe:0",
      ...(audio ? [...SAFE_INPUT, "-i", audio] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]), "-map", "0:v", "-map", "1:a",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=full_chroma_int+bicubic,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-profile:v", "high", "-g", String(FPS * 2),
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-c:a", "aac", "-b:a", "160k", "-t", (total / FPS).toFixed(4), "-fs", String(LIMITS.outputBytes), "-movflags", "+faststart", "-y", file], signal);

    const background = () => { c.globalAlpha = 1; c.fillStyle = look.background; c.fillRect(0, 0, W, H); };
    const stamp = () => {
      if (!plan.stamp) return;
      c.globalAlpha = 1; c.font = type(600, 22);
      const w = c.measureText(plan.stamp).width + 24;
      c.fillStyle = "#F0B95A"; c.fillRect(W - w - 16, H - 44, w, 32); c.fillStyle = "#101418"; c.textBaseline = "middle"; c.textAlign = "center"; c.fillText(plan.stamp, W - 16 - w / 2, H - 27);
    };
    const card = (ms: number, end: number, o: { headline: string; under: string; button: string; note: string }) => {
      const x = 192, big = fitLines(c, o.headline, 700, [104, 88, 74, 62], 1420, 3), small = o.under ? fitLines(c, o.under, 450, [44, 38, 34], 1320, 2) : null;
      const logoH = logo ? logo.height + (logo.plate ? 44 : 0) + 56 : 0, bar = logo ? 0 : 46;
      const height = logoH + bar + big.lines.length * big.size * 1.1 + (small ? 30 + small.lines.length * small.size * 1.35 : 0) + (o.button ? 52 + 84 : 0) + (o.note && !o.button ? 60 : 0);
      let y = Math.round((H - height) / 2);
      const part = (delay: number, draw: () => void) => { const a = appear(ms, delay, end); if (a.alpha <= 0) return; c.save(); c.globalAlpha = a.alpha; c.translate(0, a.dy); draw(); c.restore(); };
      c.textAlign = "left"; c.textBaseline = "alphabetic";
      if (logo) part(0, () => { drawLogo(c, logo, x, y); }); else part(0, () => { c.fillStyle = accent; c.fillRect(x, y, 72, 8); });
      y += logoH + bar;
      part(90, () => { c.font = type(700, big.size); c.letterSpacing = `${-big.size * 0.02}px`; c.fillStyle = text; big.lines.forEach((l, i) => c.fillText(l, x - big.size * 0.04, y + big.size * (0.86 + i * 1.1))); c.letterSpacing = "0px"; });
      y += big.lines.length * big.size * 1.1;
      if (small) { part(240, () => { c.font = type(450, small.size); c.fillStyle = alpha(text, 0.78); small.lines.forEach((l, i) => c.fillText(l, x, y + 30 + small.size * (0.95 + i * 1.35))); }); y += 30 + small.lines.length * small.size * 1.35; }
      if (o.button) part(300, () => {
        c.font = type(650, 38); const w = Math.min(1500, c.measureText(o.button).width) + 72;
        c.fillStyle = accent; c.beginPath(); c.roundRect(x, y + 52, w, 84, 14); c.fill();
        c.fillStyle = readable(look.background, accent); c.textBaseline = "middle"; c.fillText(o.button, x + 36, y + 52 + 43, 1500);
        if (o.note) { c.font = type(500, 34); c.fillStyle = alpha(text, 0.78); c.fillText(o.note, x + w + 36, y + 52 + 43, W - x - w - 36 - 96); }
      });
      else if (o.note) part(300, () => { c.font = type(500, 40); c.fillStyle = alpha(text, 0.78); c.fillText(o.note, x, y + 58, 1500); });
    };
    /** Everything inside the recording's frame, without the frame's own fade. */
    const picture = (i: number, ms: number) => {
      const { s } = scenes[i]!, view = viewAt(s.camera.moves, ms);
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
      c.drawImage(film, view.x * W, view.y * H, view.width * W, view.height * H, frame.x, frame.y, frame.width, frame.height);
      for (const h of s.camera.highlights) {
        const a = Math.min(ease((ms - h.startMs) / 350), ease((h.endMs - ms) / FADE));
        if (a <= 0) continue;
        const q = toScreen(h.box, view, frame);
        c.save(); c.beginPath(); c.rect(frame.x, frame.y, frame.width, frame.height); c.roundRect(q.x, q.y, q.width, q.height, 12);
        c.fillStyle = `rgba(8,12,18,${0.1 * a})`; c.fill("evenodd");
        c.globalAlpha = a; c.strokeStyle = accent; c.lineWidth = 4; c.beginPath(); c.roundRect(q.x, q.y, q.width, q.height, 12); c.stroke(); c.restore();
      }
      for (const l of labels[i]!) {
        const a = appear(ms, l.startMs, l.endMs, 10);
        if (a.alpha <= 0) continue;
        c.save(); c.globalAlpha = a.alpha; c.translate(0, a.dy);
        c.fillStyle = look.background; c.beginPath(); c.roundRect(l.box.x, l.box.y, l.box.width, l.box.height, 12); c.fill();
        c.strokeStyle = alpha(text, 0.16); c.lineWidth = 1.5; c.stroke();
        c.fillStyle = accent; c.beginPath(); c.roundRect(l.box.x + 16, l.box.y + 18, LABEL.bar, l.box.height - 36, 3); c.fill();
        c.fillStyle = text; c.font = type(LABEL.weight, LABEL.font); c.textAlign = "left"; c.textBaseline = "middle"; c.fillText(l.text, l.box.x + LABEL.padX + LABEL.bar + 4, l.box.y + l.box.height / 2 + 1, l.box.width - LABEL.padX * 1.7 - LABEL.bar);
        c.restore();
      }
    };
    const framed = (a: number, dy: number, draw: () => void) => {
      c.save(); c.globalAlpha = a; c.translate(0, dy);
      c.shadowColor = `rgba(0,0,0,${0.35 * a})`; c.shadowBlur = 40; c.shadowOffsetY = 12;
      c.fillStyle = look.background; c.beginPath(); c.roundRect(frame.x, frame.y, frame.width, frame.height, 16); c.fill();
      c.shadowColor = "transparent"; c.save(); c.clip(); draw(); c.restore();
      c.strokeStyle = alpha(text, 0.18); c.lineWidth = 1.5; c.beginPath(); c.roundRect(frame.x - 0.75, frame.y - 0.75, frame.width + 1.5, frame.height + 1.5, 16.75); c.stroke();
      c.restore();
    };
    const caption = (list: readonly PlacedCue[], ms: number) => {
      const q = list.find((x) => ms >= x.startMs && ms < x.endMs);
      if (!q) return;
      c.globalAlpha = 1; c.font = type(CAPTION.weight, CAPTION.font); c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = text;
      c.fillText(q.text, W / 2, q.box.y + q.box.height / 2, CAPTION.maxWidth);
    };

    let last: Buffer | null = null, lastKey = "", footage: Footage | null = null, i = -1, shown = -1;
    const write = async (key: string, draw: () => void) => {
      if (!last || key !== lastKey) { background(); draw(); stamp(); last = canvas.data(); lastKey = key; }
      if (!encoder.process.stdin!.write(last)) await Promise.race([once(encoder.process.stdin!, "drain").catch(() => encoder.done), encoder.done]);
      signal.throwIfAborted();
      if (encoder.process.exitCode !== null) throw new JobError("encode_failed", "The video couldn't be encoded.", true);
    };
    try {
      for (let n = 0; n < total; n++) {
        signal.throwIfAborted();
        const ms = (n / FPS) * 1000;
        if (n < openingN) { await write(`o${Math.min(n, 60)}${n > openingN - 14 ? n : ""}`, () => card(ms, (openingN / FPS) * 1000, { headline, under, button: "", note: "" })); continue; }
        if (n >= at) {
          const t = ((n - at) / FPS) * 1000, gone = ease(t / 350);
          await write(`e${n < at + 75 ? n : ""}`, () => { if (gone < 1) framed(1 - gone, 0, () => c.drawImage(before, frame.x, frame.y)); if (t > 200) card(t - 200, Infinity, { headline: closing, under: "", button: plan.callToAction, note: plan.address }); });
          continue;
        }
        const next = scenes.findLastIndex((x) => n >= x.startN), { s, startN } = scenes[next]!, t = ((n - startN) / FPS) * 1000;
        const firstFrame = Math.floor((s.timing.segments[0]!.srcStart / 1000) * FPS + 1e-6);
        if (next !== i) { await footage?.close(); footage = new Footage(s.footage, firstFrame, signal); i = next; shown = -1; }
        const lastFrame = Math.max(0, Math.ceil((s.timing.segments.at(-1)!.srcEnd / 1000) * FPS - 1e-6) - 1 - firstFrame);
        const pixels = await footage!.at(clamp(Math.floor((srcAt(s.timing, t) / 1000) * FPS + 1e-6) - firstFrame, 0, lastFrame));
        if (footage!.version !== shown) { f.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, FRAME_BYTES), W, H), 0, 0); shown = footage!.version; }
        const fade = ease(t / (i === 0 ? 400 : 220)), view = viewAt(s.camera.moves, t);
        const busy = t < 450 || labels[i]!.some((l) => (t > l.startMs - 40 && t < l.startMs + 500) || (t > l.endMs - 350 && t < l.endMs + 40)) || s.camera.highlights.some((h) => (t > h.startMs - 40 && t < h.startMs + 400) || (t > h.endMs - 350 && t < h.endMs + 40));
        const cue = placed[i]!.findIndex((q) => t >= q.startMs && t < q.endMs);
        const isLast = n === startN + scenes[next]!.n - 1;
        await write([i, shown, view.x, view.y, view.width, cue, busy || isLast ? n : "", labels[i]!.findIndex((l) => t >= l.startMs && t < l.endMs)].join("|"), () => {
          if (i === 0) framed(fade, (1 - fade) * 18, () => picture(i, t));
          else framed(1, 0, () => { picture(i, t); if (fade < 1) { c.globalAlpha = 1 - fade; c.drawImage(before, frame.x, frame.y); c.globalAlpha = 1; } });
          caption(placed[i]!, t);
        });
        if (isLast) b.drawImage(canvas as Canvas, frame.x, frame.y, frame.width, frame.height, 0, 0, frame.width, frame.height);
      }
      encoder.process.stdin!.end();
      const { code, stderr } = await encoder.done;
      signal.throwIfAborted();
      if (code !== 0) { console.error(JSON.stringify({ level: "error", msg: "encode failed", detail: stderr.slice(-1500) })); throw new JobError("encode_failed", "The video couldn't be encoded.", true); }
    } finally {
      await footage?.close();
      if (encoder.process.exitCode === null) encoder.stop();
      await encoder.done.catch(() => {});
    }
    // The poster shows the end of the workflow: the last focus area if there is one, otherwise late in the last scene.
    const end = scenes.at(-1)!, focus = end.s.camera.focus.at(-1), late = end.s.timing.durationMs;
    const posterMs = startMs(end) + (focus ? Math.min((focus.startMs + focus.endMs) / 2 + 400, late - 200) : late * 0.8);
    return { file, durationMs: Math.round(durationMs), frames: total, sceneStartsMs: scenes.map((x) => Math.round(startMs(x))), cues: cues.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })), captionProblems: captionProblems(cues, durationMs), posterMs: Math.round(posterMs) } satisfies Rendered;
  },
};
