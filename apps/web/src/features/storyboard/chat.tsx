"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Mic, Square } from "lucide-react";
import { startJob } from "@/app/actions";
import { Button } from "@/components/ui";
import { addPhrase, useDictation } from "@/lib/dictation";
import type { Turn } from "./data";

const MAX = 6000;

/** Talk the video through with Brag, by voice or typing. A change saves a new script version and redraws the storyboard. */
export function StoryChat({ projectId, versionId, turns, disabled }: { projectId: string; versionId: string; turns: Turn[]; disabled: boolean }) {
  const router = useRouter();
  const [words, setWords] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // One key per message: a double click or network retry returns the same job.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const { supported, listening, interim, problem, record, stop } = useDictation((phrase) => setWords((w) => addPhrase(w, phrase, MAX)));
  const send = () => start(async () => {
    const r = await startJob({ projectId, kind: "regenerate_scene", idempotencyKey: key, payload: { parentVersionId: versionId, sceneKey: null, instruction: words.trim() } });
    if (r.ok) { setError(null); setWords(""); setKey(crypto.randomUUID()); router.refresh(); } else setError(r.error);
  });
  return (
    <section className="panel p-5" aria-labelledby="chat">
      <h2 id="chat" className="text-xl font-semibold">Talk it through with Brag</h2>
      <p id="chat-hint" className="mt-1 max-w-2xl text-muted">Ask a question or say what to change. Put exact lines in quotes and Brag keeps your words. Earlier versions stay in the history.</p>
      {turns.length > 0 && (
        <ol className="mt-4 max-h-96 space-y-3 overflow-y-auto" aria-label="Conversation">
          {turns.map((t) => (
            <li key={t.id} className="space-y-2">
              <p className="ml-auto w-fit max-w-xl whitespace-pre-wrap rounded-lg border border-line px-3 py-2">{t.said}</p>
              <p className="w-fit max-w-xl whitespace-pre-wrap text-muted"><strong>Brag:</strong> {t.reply ?? (t.state === "waiting" ? "Thinking…" : t.state === "failed" ? "That didn't go through. Send it again." : "Done.")}</p>
            </li>
          ))}
        </ol>
      )}
      <textarea className="field mb-3 mt-4" rows={3} maxLength={MAX} aria-label="Message to Brag" aria-describedby="chat-hint" value={words} onChange={(e) => setWords(e.target.value)} placeholder='Open on the problem. In scene 1 say "Where did this claim start?"' />
      <div className="flex flex-wrap gap-3">
        <Button disabled={disabled || pending || listening || !words.trim()} onClick={send}>{pending ? "Sending…" : "Send"}</Button>
        {listening
          ? <Button variant="danger" onClick={stop}><Square size={15} aria-hidden /> Stop recording</Button>
          : <Button variant="secondary" disabled={!supported} onClick={record}><Mic size={16} aria-hidden /> Speak</Button>}
      </div>
      <p role="status" className="mt-2 text-sm text-muted">{listening ? interim || "Listening…" : ""}</p>
      {!supported && <p className="text-sm text-warn">This browser can&apos;t turn speech into text. Type instead, or use Chrome, Edge or Safari to record.</p>}
      {(problem || error) && <p role="alert" className="text-sm text-bad">{problem || error}</p>}
    </section>
  );
}
