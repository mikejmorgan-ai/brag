import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobError, turns, type Alignment, type ProjectBrief, type SpeechResult, type TtsProvider } from "@brag/contracts";
import { speak } from "@brag/contracts/rules";
import { probe } from "../media/probe.ts";
import { LOCAL_ONLY, QUIET, run } from "../media/run.ts";
import { mapToWritten } from "./align.ts";

/** A breath between speakers. */
export const TURN_GAP_MS = 320;

export interface DialogueRequest { narration: string; rules: ProjectBrief["pronunciations"]; presenterVoiceId: string; customerVoiceId: string; signal: AbortSignal }

/**
 * Voices each turn with its speaker, then joins them into one file. Word times are each provider's own, moved
 * by the measured length of what came before. If any turn has none, the scene has no timed captions.
 */
export async function speakDialogue(provider: TtsProvider, o: DialogueRequest): Promise<{ speech: SpeechResult; alignment: Alignment | null }> {
  const parts = turns(o.narration);
  const dir = await mkdtemp(join(tmpdir(), "brag-media-dialogue-"));
  try {
    const words: Alignment["words"] = [], files: string[] = [], made: SpeechResult[] = [];
    let at = 0, timed = true;
    for (const [i, turn] of parts.entries()) {
      const { text, spans } = speak(turn.text, o.rules), voiceId = turn.speaker === "customer" ? o.customerVoiceId : o.presenterVoiceId;
      const speech = await provider.synthesize({ text, voiceId, signal: o.signal });
      const file = join(dir, `turn-${i}.${speech.mimeType === "audio/wav" ? "wav" : "mp3"}`), pcm = join(dir, `turn-${i}.pcm.wav`);
      await writeFile(file, speech.audio);
      // Every turn gets the same format, and its pause, before anything is measured.
      await run("ffmpeg", [...QUIET, "-y", ...LOCAL_ONLY, "-i", file,
        "-af", i < parts.length - 1 ? `apad=pad_dur=${TURN_GAP_MS / 1000}` : "anull", "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", pcm], { signal: o.signal });
      const { durationMs } = await probe(pcm, o.signal);
      const own = mapToWritten(turn.text, text, spans, speech.alignment);
      if (!own) timed = false;
      else words.push(...own.words.map((w) => ({ ...w, startMs: w.startMs + at, endMs: w.endMs + at, ...(turn.speaker === "customer" ? { speaker: "customer" as const } : {}) })));
      at += durationMs;
      files.push(pcm); made.push(speech);
    }
    if (!made.length) throw new JobError("no_narration", "This scene has no narration to speak.");
    const list = join(dir, "turns.txt"), out = join(dir, "scene.mp3");
    await writeFile(list, files.map((f) => `file '${f}'`).join("\n"));
    await run("ffmpeg", [...QUIET, "-y", ...LOCAL_ONLY, "-f", "concat", "-safe", "0", "-i", list, "-c:a", "libmp3lame", "-b:a", "128k", out], { signal: o.signal });
    const costs = made.map((m) => m.estimatedCostUsd);
    return {
      alignment: timed ? { words } : null,
      speech: {
        audio: new Uint8Array(await readFile(out)), mimeType: "audio/mpeg", alignment: null,
        characters: made.reduce((n, m) => n + m.characters, 0),
        estimatedCostUsd: costs.some((c) => c === null) ? null : costs.reduce<number>((n, c) => n + c!, 0),
        config: { ...made[0]!.config, turns: parts.length, customerVoiceId: o.customerVoiceId },
      },
    };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
