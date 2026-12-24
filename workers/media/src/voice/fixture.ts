/**
 * FIXTURE narration for tests and development: one soft beep per word, so there is real audio with exact timings
 * and no paid key. It deliberately isn't a voice. Brag must never narrate with a robotic speech synthesizer.
 */
import type { SpeechRequest, SpeechResult, TtsProvider, Voice } from "@brag/contracts";

const RATE = 16_000;
const TONES: Record<string, number> = { "fixture-beep-low": 330, "fixture-beep-high": 440 };
const VOICES: Voice[] = [
  { id: "fixture-beep-low", name: "Test beeps, low", language: "en", previewUrl: null },
  { id: "fixture-beep-high", name: "Test beeps, high", language: "en", previewUrl: null },
];

export class FixtureTtsProvider implements TtsProvider {
  readonly id = "fixture" as const;
  constructor() { if (process.env.NODE_ENV === "production") throw new Error("Test narration can't run in production."); }
  listVoices = async () => VOICES;

  async synthesize({ text, voiceId, signal }: SpeechRequest): Promise<SpeechResult> {
    signal.throwIfAborted();
    const words = text.split(/\s+/).filter(Boolean), clips = words.map((w) => beep(w, TONES[voiceId] ?? 330));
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
    return { audio: wav(pcm), mimeType: "audio/wav", alignment: { words: timed }, characters: [...text].length, estimatedCostUsd: null, config: { model: "beep", fixture: true } };
  }
}

/** About as long as the word takes to say, with a short fade at each end. */
function beep(word: string, hz: number): Int16Array {
  const n = Math.round(RATE * Math.min(0.9, 0.16 + 0.05 * [...word].length)), fade = RATE * 0.015;
  return Int16Array.from({ length: n }, (_, i) => 5000 * Math.min(1, i / fade, (n - i) / fade) * Math.sin((2 * Math.PI * hz * i) / RATE));
}
function wav(pcm: Int16Array): Uint8Array {
  const b = Buffer.alloc(44 + pcm.byteLength);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.byteLength, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.byteLength, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(b, 44);
  return new Uint8Array(b);
}
