"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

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

/** Talk instead of type. Finished phrases go to `onPhrase`; `interim` is what's being heard right now. */
export function useDictation(onPhrase: (phrase: string) => void) {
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
      if (done.trim()) onPhrase(done.trim());
      setInterim(live);
    };
    r.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") setProblem(e.error === "not-allowed" ? "Brag can't use your microphone. Allow it in your browser's address bar, or type instead." : "Recording stopped. Try again, or type instead."); };
    r.onend = () => { active.current = null; setListening(false); setInterim(""); };
    try { r.start(); active.current = r; setProblem(""); setListening(true); } catch { setProblem("Recording couldn't start. Type instead."); }
  };
  return { supported, listening, interim, problem, record, stop: () => active.current?.stop() };
}
export const addPhrase = (text: string, phrase: string, max: number) => `${text}${text && !/\s$/.test(text) ? " " : ""}${phrase}`.slice(0, max);
