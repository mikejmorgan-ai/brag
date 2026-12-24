/**
 * FIXTURE voice for tests and development. FFmpeg's built-in "flite" synthesizer speaks each word on its own;
 * the words are then joined, so the timings are the positions where the audio was really placed.
 * It sounds robotic. It exists to exercise real audio and real timings without a paid key.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SpeechRequest, SpeechResult, TtsProvider, Voice } from "@brag/contracts";
import { QUIET, run } from "../media/run.ts";

const RATE = 16_000;
const VOICES: Voice[] = [
  { id: "fixture-slt", name: "Fixture voice A", language: "en", previewUrl: null },
  { id: "fixture-rms", name: "Fixture voice B", language: "en", previewUrl: null },
];
const cache = new Map<string, Int16Array>();

export class FixtureTtsProvider implements TtsProvider {
  readonly id = "fixture" as const;
  constructor() { if (process.env.NODE_ENV === "production") throw new Error("The fixture voice can't run in production."); }
  listVoices = async () => VOICES;

  async synthesize({ text, voiceId, signal }: SpeechRequest): Promise<SpeechResult> {
    const words = text.split(/\s+/).filter(Boolean);
    const dir = await mkdtemp(join(tmpdir(), "brag-media-voice-"));
    try {
      const clips: Int16Array[] = new Array(words.length);
      let next = 0;
      await Promise.all(Array.from({ length: 3 }, async () => {
        for (let i = next++; i < words.length; i = next++) clips[i] = await say(words[i]!, voiceId.replace("fixture-", ""), join(dir, `${i}.txt`), signal);
      }));
      const gap = (w: string) => Math.round(RATE * (/[.!?]["')]?$/.test(w) ? 0.38 : /[,;:]$/.test(w) ? 0.2 : 0.045));
      const pcm = new Int16Array(clips.reduce((n, c, i) => n + c.length + gap(words[i]!), 0));
      let at = 0;
      const ms = (n: number) => Math.round((n / RATE) * 1000);
      const timed = clips.map((c, i) => {
        pcm.set(c, at);
        const w = { text: words[i]!, startMs: ms(at), endMs: ms(at + c.length) };
        at += c.length + gap(words[i]!);
        return w;
      });
      return { audio: wav(pcm), mimeType: "audio/wav", alignment: { words: timed }, characters: [...text].length, estimatedCostUsd: null, config: { model: "flite", fixture: true } };
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}

async function say(word: string, voice: string, file: string, signal: AbortSignal): Promise<Int16Array> {
  const letters = word.replace(/[^\p{L}\p{N}'-]/gu, "") || "and";
  const key = `${voice}:${letters}`;
  const hit = cache.get(key);
  if (hit) return hit;
  await writeFile(file, letters);
  const v = ["slt", "rms"].includes(voice) ? voice : "slt";
  const { stdout } = await run("ffmpeg", [...QUIET, "-f", "lavfi", "-i", `flite=textfile=${file}:voice=${v}`, "-ar", String(RATE), "-ac", "1", "-f", "s16le", "-"], { signal, timeoutMs: 20_000 });
  const all = new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.byteLength & ~1)));
  const loud = (n: number) => Math.abs(n) > 250;
  const from = all.findIndex(loud), to = all.findLastIndex(loud);
  const clip = from < 0 ? all : all.slice(Math.max(0, from - 160), Math.min(all.length, to + 320));
  cache.set(key, clip);
  return clip;
}
function wav(pcm: Int16Array): Uint8Array {
  const b = Buffer.alloc(44 + pcm.byteLength);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.byteLength, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.byteLength, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(b, 44);
  return new Uint8Array(b);
}
