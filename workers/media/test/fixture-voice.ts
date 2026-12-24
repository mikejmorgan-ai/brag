/**
 * FIXTURE VOICE, for tests and development only. FFmpeg's robotic "flite" speaks one word at a time, so every word's
 * start and end are known from the audio itself. Never offered in the app and refused when NODE_ENV=production.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Alignment } from "@brag/contracts";
import { must, withTemp } from "../src/ffmpeg.ts";
import type { Speaker } from "../src/voice/handler.ts";

const RATE = 16_000;
export const FIXTURE_VOICES = [{ id: "fixture-kal", name: "Fixture voice (test only)", language: "en", previewUrl: null }, { id: "fixture-slt", name: "Fixture voice two (test only)", language: "en", previewUrl: null }];
export const calls: string[] = [];
export const fixtureVoice: Speaker = {
  id: "fixture",
  config: () => ({ fixture: true, engine: "flite" }),
  listVoices: async () => FIXTURE_VOICES,
  synthesize: async ({ text, voiceId, signal }) => withTemp(async (dir) => {
    calls.push(text);
    const words: Alignment["words"] = [], parts: Buffer[] = [], file = join(dir, "word.txt");
    let ms = 0;
    const add = (pcm: Buffer) => { parts.push(pcm); ms += (pcm.length / 2 / RATE) * 1000; };
    for (const word of text.split(/\s+/).filter(Boolean)) {
      await writeFile(file, word.replace(/[^\p{L}\p{N}'’]+/gu, " ").trim() || "and");
      const { stdout } = await must("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `flite=textfile=${file}:voice=${voiceId === "fixture-slt" ? "slt" : "kal16"}`, "-af", "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,atempo=1.25", "-ar", String(RATE), "-ac", "1", "-f", "s16le", "pipe:1"], signal, "fixture_voice", "The fixture voice needs an FFmpeg build with flite.");
      const startMs = Math.round(ms); add(stdout);
      words.push({ text: word, startMs, endMs: Math.round(ms) });
      add(Buffer.alloc(2 * Math.round(RATE * (/[.!?]$/.test(word) ? 0.35 : /[,;:]$/.test(word) ? 0.18 : 0.04))));
    }
    const pcm = Buffer.concat(parts), head = Buffer.alloc(44);
    head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
    head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
    return { audio: new Uint8Array(Buffer.concat([head, pcm])), mimeType: "audio/wav", alignment: { words }, characters: text.length, estimatedCostUsd: null, config: { fixture: true, engine: "flite" } };
  }),
};
