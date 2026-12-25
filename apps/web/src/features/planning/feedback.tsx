"use client";
import { useState } from "react";
import { Mic, Square } from "lucide-react";
import { StartJobButton } from "@/components/start-job-button";
import { Button } from "@/components/ui";
import { addPhrase, useDictation } from "@/lib/dictation";

const MAX = 6000;

/** One place to say everything that should change, by voice or typing. The result is a new version; the old one stays in history. */
export function ScriptFeedback({ projectId, versionId, disabled }: { projectId: string; versionId: string; disabled: boolean }) {
  const [words, setWords] = useState("");
  const { supported, listening, interim, problem, record, stop } = useDictation((phrase) => setWords((w) => addPhrase(w, phrase, MAX)));
  return (
    <section className="panel p-5" aria-labelledby="feedback">
      <h2 id="feedback" className="text-xl font-semibold">Change the whole script</h2>
      <p id="feedback-hint" className="mt-1 max-w-2xl text-muted">Say or paste everything you want different, all at once. Put exact lines in quotes and Brag keeps your words. Your current version stays in the history.</p>
      <div className="mt-4">
        {listening
          ? <Button variant="danger" onClick={stop}><Square size={15} aria-hidden /> Stop recording</Button>
          : <Button variant="secondary" disabled={!supported} onClick={record}><Mic size={16} aria-hidden /> Record my feedback</Button>}
      </div>
      <p role="status" className="mt-2 text-sm text-muted">{listening ? interim || "Listening…" : ""}</p>
      {!supported && <p className="text-sm text-warn">This browser can&apos;t turn speech into text. Type instead, or use Chrome, Edge or Safari to record.</p>}
      {problem && <p role="alert" className="text-sm text-bad">{problem}</p>}
      <textarea className="field mb-3 mt-2" rows={4} maxLength={MAX} aria-label="Your feedback on the script" aria-describedby="feedback-hint" value={words} onChange={(e) => setWords(e.target.value)} placeholder='Make it shorter. In scene 1 say "Where did this claim start?"' />
      <StartJobButton label="Rewrite the script" disabled={disabled || listening || !words.trim()} projectId={projectId} kind="regenerate_scene" payload={{ parentVersionId: versionId, sceneKey: null, instruction: words.trim() }} />
    </section>
  );
}
