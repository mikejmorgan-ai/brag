import { describe, expect, it } from "vitest";
import { hasMediaTools } from "../src/media/run.ts";
import { speakDialogue } from "../src/voice/dialogue.ts";
import { FixtureTtsProvider } from "../src/voice/fixture.ts";

describe.skipIf(!(await hasMediaTools()))("two voices", () => {
  it("speaks each turn in its speaker's voice and times the words in order", async () => {
    const tts = new FixtureTtsProvider(), used: string[] = [], synthesize = tts.synthesize.bind(tts);
    tts.synthesize = async (r) => { used.push(`${r.voiceId}:${r.text}`); return synthesize(r); };
    const [a, b] = await tts.listVoices();
    const { speech, alignment } = await speakDialogue(tts, { narration: "Presenter: Hi Sam.\nCustomer: Show me.", rules: [], presenterVoiceId: a!.id, customerVoiceId: b!.id, signal: new AbortController().signal });
    expect(used).toEqual([`${a!.id}:Hi Sam.`, `${b!.id}:Show me.`]);
    expect(speech).toMatchObject({ mimeType: "audio/mpeg", characters: 15 });
    expect(speech.audio.length).toBeGreaterThan(1000);
    expect(alignment!.words.map((w) => [w.text, w.speaker ?? "presenter"])).toEqual([["Hi", "presenter"], ["Sam.", "presenter"], ["Show", "customer"], ["me.", "customer"]]);
    expect(alignment!.words[2]!.startMs).toBeGreaterThan(alignment!.words[1]!.endMs);
  });
});
