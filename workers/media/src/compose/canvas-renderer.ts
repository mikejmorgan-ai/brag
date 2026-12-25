import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { createCanvas, ImageData, loadImage, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import { JobError } from "@brag/contracts";
import { LOCAL_ONLY, probe, QUIET } from "../media/probe.ts";
import { start } from "../media/run.ts";
import { FPS, framesToMs, sourceAt } from "@brag/contracts/rules";
import { mixSound } from "./audio.ts";
import { buildCues } from "./captions.ts";
import { cameraAt, highlightAt, planShots } from "./camera.ts";
import { clipToWindow, drawEnding, drawGround, drawHighlight, drawOpening, drawPlaced, drawPointer, placeCaptions, placeCta, placeLabels, windowArt, type LogoArt } from "./draw.ts";
import { assertDrawable, loadFonts } from "./text.ts";
import { contrast, readableOn, themeFor } from "./theme.ts";
import { CONTENT, HEIGHT, WIDTH, type Brand, type Composition, type Cue, type PlacedBox, type PosterCandidate, type Renderer, type RenderReport } from "./types.ts";

const FRAME = WIDTH * HEIGHT * 4;
const CROSSFADE = 7;
/** 8 Mbit/s caps the longest allowed video at about 180 MB, well under the storage limit. */
const ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-maxrate", "8M", "-bufsize", "16M", "-pix_fmt", "yuv420p", "-g", String(FPS * 2),
  "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"];

/** Canvas frames piped to FFmpeg, one decoder and one encoder at a time, so memory stays flat at any length. */
export class CanvasRenderer implements Renderer {
  readonly id = "canvas-ffmpeg";
  async render(c: Composition, { signal, onScene }: Parameters<Renderer["render"]>[1]): Promise<RenderReport> {
    const began = Date.now();
    loadFonts();
    for (const [where, text] of [["The opening", c.text.opening], ["The ending", `${c.text.closing} ${c.text.callToAction} ${c.text.link}`],
      ...c.scenes.map((s) => [`Scene "${s.title}"`, [...s.labels, ...(s.words ?? []).map((w) => w.text)].join(" ")])] as [string, string][]) assertDrawable(where, text);
    const theme = themeFor(c.brand), logo = await loadLogo(c.brand, signal);
    const sceneStarts: number[] = [];
    let total = c.openingFrames;
    for (const s of c.scenes) { sceneStarts.push(total); total += s.frames; }
    total += c.endingFrames;
    const audio = await mixSound(c, sceneStarts, total, signal);

    const videoPath = join(c.workDir, "video.mp4");
    const enc = start("ffmpeg", [...QUIET, "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-video_size", `${WIDTH}x${HEIGHT}`, "-framerate", String(FPS), "-i", "pipe:0", ...LOCAL_ONLY, "-i", audio,
      "-map", "0:v:0", "-map", "1:a:0", "-vf", "scale=out_color_matrix=bt709:out_range=tv", ...ENCODE, "-shortest", videoPath], { signal, timeoutMs: 1_750_000 });
    const canvas = createCanvas(WIDTH, HEIGHT), ctx = canvas.getContext("2d");
    const before = createCanvas(WIDTH, HEIGHT), beforeCtx = before.getContext("2d");
    const footage = createCanvas(WIDTH, HEIGHT), footageCtx = footage.getContext("2d");
    const frame = windowArt(theme, c.text.site);
    const decoded: RenderReport["decoded"] = [], boxes: PlacedBox[] = [], cues: Cue[] = [];
    let poster: PosterCandidate | null = null, frames = 0;

    const push = async () => {
      signal.throwIfAborted();
      frames++;
      if (enc.child.stdin.write(canvas.data())) return;
      // If the encoder dies while we wait, its exit has to end the wait.
      await new Promise<void>((resolve, reject) => {
        const drained = () => { enc.child.off("close", closed); resolve(); };
        const closed = () => { enc.child.stdin.off("drain", drained); enc.done.then(() => reject(new Error("The encoder stopped early")), reject); };
        enc.child.stdin.once("drain", drained); enc.child.once("close", closed);
      });
    };
    const keep = () => { beforeCtx.drawImage(canvas, 0, 0); };
    const blend = (f: number) => { if (f < CROSSFADE) { ctx.save(); ctx.globalAlpha = 1 - (f + 1) / (CROSSFADE + 1); ctx.drawImage(before, 0, 0); ctx.restore(); } };

    try {
      for (let f = 0; f < c.openingFrames; f++) { drawOpening(ctx, f, theme, c.text, logo); await push(); }
      keep();
      for (const [i, s] of c.scenes.entries()) {
        const at = sceneStarts[i]!, atMs = framesToMs(at), shots = planShots(s);
        const own = s.words && s.narration ? buildCues(s.words.map((w) => ({ ...w, startMs: w.startMs + s.narration!.atMs, endMs: w.endMs + s.narration!.atMs })), framesToMs(s.frames)) : [];
        const placed = own.map((q) => ({ ...q, startMs: q.startMs + atMs, endMs: q.endMs + atMs }));
        cues.push(...placed);
        const captions = placeCaptions(i, placed, shots, at), labels = placeLabels(i, s, shots, at, captions);
        const ask = placeCta(i, s, c.text, shots, at, [...captions, ...labels]);
        boxes.push(...[...captions, ...labels, ...ask].map((p) => p.box));
        const reader = decode(s, signal), wanted = Math.floor((s.footageMs / 1000) * FPS);
        let got = 0, needed = 0;
        try {
          for (let f = 0; f < s.frames; f++) {
            // Every frame shown is a real frame of the recording. Speeding up skips some, and a still stretch repeats one.
            const sourceMs = sourceAt(s.pace, framesToMs(Math.min(f, s.footageFrames))), target = Math.min(wanted - 1, Math.floor((sourceMs / 1000) * FPS + 1e-6));
            needed = target + 1;
            if (got <= target) {
              let raw: Uint8ClampedArray | null = null;
              while (got <= target && (raw = await reader.next())) got++;
              if (raw) footageCtx.putImageData(new ImageData(raw, WIDTH, HEIGHT), 0, 0);
              else if (target + 1 - got > 3) throw new JobError("footage_incomplete", `The recording for scene ${i + 1}, "${s.title}", ended early. Record it again.`);
            }
            const view = cameraAt(shots, f);
            drawGround(ctx, at + f, theme);
            // The window springs up out of the opening card. After that it stays put.
            const grow = i === 0 && f < 18 ? 1 - 0.06 * 2 ** (-f / 3) : 1;
            ctx.save(); ctx.translate(WIDTH / 2, HEIGHT / 2); ctx.scale(grow, grow); ctx.translate(-WIDTH / 2, -HEIGHT / 2);
            ctx.drawImage(frame, 0, 0);
            clipToWindow(ctx, () => drawFootage(ctx, footage, view));
            if (f === Math.floor(s.frames * 0.72)) {
              const detail = measureDetail(footage);
              if (!poster || detail > poster.detail * 1.05) poster = { scene: i, detail, jpeg: new Uint8Array(await canvas.encode("jpeg", 90)) };
            }
            const mark = highlightAt(shots, f);
            clipToWindow(ctx, () => { if (mark) drawHighlight(ctx, mark.region, view, mark.alpha, theme); drawPointer(ctx, s.events, s.trimStartMs + sourceMs, view); });
            ctx.restore();
            for (const p of [...labels, ...captions, ...ask]) if (at + f >= p.box.fromFrame && at + f < p.box.toFrame) drawPlaced(ctx, p, at + f, theme);
            blend(f);
            await push();
          }
        } finally { await reader.close(); }
        decoded.push({ expected: needed, got });
        keep();
        await onScene?.(i);
      }
      for (let f = 0; f < c.endingFrames; f++) { drawEnding(ctx, f, theme, c.text, logo, total - c.endingFrames); blend(f); await push(); }
      enc.child.stdin.end();
      await enc.done;
    } catch (e) {
      enc.child.kill("SIGKILL");
      await enc.done.catch(() => {});
      throw signal.aborted ? signal.reason : e;
    }
    if (!poster) throw new Error("No scene was drawn");
    if ((await stat(videoPath)).size === 0) throw new Error("The encoder wrote nothing");
    return { videoPath, frames, sceneStarts, decoded, boxes, cues, poster, seconds: (Date.now() - began) / 1000 };
  }
}

function drawFootage(ctx: SKRSContext2D, footage: Canvas, v: { zoom: number; x: number; y: number }) {
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(footage, v.x * WIDTH, v.y * HEIGHT, WIDTH / v.zoom, HEIGHT / v.zoom, CONTENT.x, CONTENT.y, CONTENT.width, CONTENT.height);
}

/** Reads exact raw frames from a scene recording: trimmed, at a constant 30 fps. */
function decode(s: Composition["scenes"][number], signal: AbortSignal) {
  const sec = (ms: number) => (ms / 1000).toFixed(3);
  const d = start("ffmpeg", [...QUIET, ...LOCAL_ONLY, "-ss", sec(s.trimStartMs), "-t", sec(s.footageMs), "-i", s.file, "-an", "-sn", "-dn", "-map", "0:v:0",
    "-vf", `setpts=PTS-STARTPTS,fps=${FPS},scale=${WIDTH}:${HEIGHT}:in_color_matrix=bt709:flags=bicubic`, "-pix_fmt", "rgba", "-frames:v", String(Math.floor((s.footageMs / 1000) * FPS)), "-f", "rawvideo", "pipe:1"],
  { signal, streamOutput: true, timeoutMs: 1_750_000 });
  const chunks = (d.child.stdout as Readable)[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const frame = new Uint8ClampedArray(FRAME);
  let left: Buffer | null = null, ended = false;
  return {
    async next(): Promise<Uint8ClampedArray | null> {
      let filled = 0;
      while (filled < FRAME && !ended) {
        if (!left) { const r = await chunks.next(); if (r.done) { ended = true; await d.done; return null; } left = r.value; }
        const n = Math.min(left.length, FRAME - filled);
        frame.set(left.subarray(0, n), filled); filled += n;
        left = n < left.length ? left.subarray(n) : null;
      }
      return filled === FRAME ? frame : null;
    },
    async close() { d.child.kill("SIGKILL"); d.child.stdout.destroy(); await d.done.catch(() => {}); },
  };
}

function shrink(source: Canvas) {
  const small = createCanvas(96, 54), x = small.getContext("2d");
  x.drawImage(source, 0, 0, 96, 54);
  return x.getImageData(0, 0, 96, 54).data;
}
/** Spread of brightness across the frame: a loading or empty screen scores low, a full one high. */
function measureDetail(canvas: Canvas): number {
  const d = shrink(canvas);
  let sum = 0, square = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!; sum += l; square += l * l; }
  return Math.sqrt(square / n - (sum / n) ** 2);
}

async function loadLogo(brand: Brand | null, signal: AbortSignal): Promise<LogoArt | null> {
  if (!brand?.logoPath) return null;
  // Read the size before decoding: a small file can unpack into an enormous picture.
  const v = (await probe(brand.logoPath, signal)).video;
  if (!v || !["png", "mjpeg", "webp"].includes(v.codec) || v.width < 1 || v.height < 1 || v.width * v.height > 25_000_000) throw new JobError("logo_invalid", "The brand kit's logo couldn't be used. Upload a PNG, JPEG or WebP under 5000 pixels wide.");
  const image = await loadImage(brand.logoPath);
  const probeCanvas = createCanvas(48, 48), x = probeCanvas.getContext("2d");
  x.drawImage(image, 0, 0, 48, 48);
  const d = x.getImageData(0, 0, 48, 48).data;
  const total = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]! / 255; weight += a; for (const k of [0, 1, 2]) total[k] = total[k]! + d[i + k]! * a; }
  if (weight < 1) throw new JobError("logo_invalid", "The brand kit's logo is blank.");
  const mean = `#${total.map((v) => Math.round(v / weight).toString(16).padStart(2, "0")).join("")}`;
  // A dark logo on a dark background gets a light plate instead of disappearing, and the other way round.
  return { image, plate: weight < 48 * 48 * 0.98 && contrast(mean, brand.backgroundColor) < 1.8 ? readableOn(brand.backgroundColor) : null };
}
