"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, Square } from "lucide-react";
import { BRIEF_LIMITS } from "@brag/contracts";
import { Button } from "@/components/ui";

/** The browser's own speech recognition. Not in TypeScript's DOM types. */
interface Recognition {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
}
const recognizer = () => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
const never = () => () => {};

export function Vision({ vision, surpriseMe, error }: { vision: string; surpriseMe: boolean; error?: string }) {
  const [words, setWords] = useState(vision);
  const [surprise, setSurprise] = useState(surpriseMe);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [problem, setProblem] = useState("");
  const active = useRef<Recognition | null>(null);
  const supported = useSyncExternalStore(never, () => !!recognizer(), () => true);
  useEffect(() => () => active.current?.stop(), []);

  const record = () => {
    const Kind = recognizer();
    if (!Kind) return;
    const r = new Kind();
    r.continuous = true; r.interimResults = true; r.lang = navigator.language || "en-US";
    r.onresult = (e) => {
      let done = "", live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i]![0]!.transcript;
        if (e.results[i]!.isFinal) done += piece; else live += piece;
      }
      if (done.trim()) setWords((w) => `${w}${w && !/\s$/.test(w) ? " " : ""}${done.trim()}`.slice(0, BRIEF_LIMITS.vision));
      setInterim(live);
    };
    r.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") setProblem(e.error === "not-allowed" ? "Brag can't use your microphone. Allow it in your browser's address bar, or type instead." : "Recording stopped. Try again, or type instead."); };
    r.onend = () => { active.current = null; setListening(false); setInterim(""); };
    try { r.start(); active.current = r; setProblem(""); setListening(true); } catch { setProblem("Recording couldn't start. Type instead."); }
  };

  return (
    <fieldset className="rounded-xl border border-line p-5">
      <legend className="px-2 font-semibold">Your vision for this video <span className="ml-1 rounded-md border border-warn/50 px-2 py-0.5 text-xs font-medium text-warn">Beta</span></legend>
      <p id="vision-hint" className="text-muted">Press record and talk: what should the video do, what must be in it, and what don&apos;t you want? Not sure? Ask Brag to surprise you.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {listening
          ? <Button variant="danger" onClick={() => active.current?.stop()}><Square size={15} aria-hidden /> Stop recording</Button>
          : <Button variant="secondary" disabled={!supported} onClick={record}><Mic size={16} aria-hidden /> Record my vision</Button>}
        <Button variant={surprise ? "primary" : "secondary"} aria-pressed={surprise} onClick={() => setSurprise(!surprise)}>Brag, surprise me</Button>
      </div>
      <p role="status" className="mt-2 text-sm text-muted">{listening ? interim || "Listening…" : surprise ? "Brag will pick the angle. Anything you add below still counts." : ""}</p>
      {!supported && <p className="text-sm text-warn">This browser can&apos;t turn speech into text. Type your vision, or use Chrome, Edge or Safari to record.</p>}
      {problem && <p role="alert" className="text-sm text-bad">{problem}</p>}
      <textarea id="vision" name="vision" rows={4} maxLength={BRIEF_LIMITS.vision} aria-label="Your vision, in your words" aria-describedby="vision-hint" aria-invalid={!!error} className="field mt-3" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Show how fast it is to send an invoice. Don't show the settings pages." />
      {error && <p role="alert" className="mt-1.5 text-sm text-bad">{error}</p>}
      <p className="mt-2 text-sm text-muted">Only the words are saved, and you can edit them. Your browser does the speech-to-text and may send audio to its maker to do it.</p>
      <input type="hidden" name="surpriseMe" value={surprise ? "on" : ""} />
    </fieldset>
  );
}
