"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { startJob } from "@/app/actions";
import { Button } from "@/components/ui";
import { StartJobButton } from "@/components/start-job-button";
import { saveVoice } from "./actions";
import type { VoiceOption } from "./data";

export function VoicePicker({ projectId, voiceId, voices, samples, disabled }: { projectId: string; voiceId: string; voices: VoiceOption[]; samples: Record<string, string>; disabled: boolean }) {
  const router = useRouter();
  const [chosen, setChosen] = useState(voiceId);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!voices.length) return (
    <div>
      <p className="mb-4 text-muted">Get the list of voices and hear a short sample of the first one.</p>
      <StartJobButton projectId={projectId} kind="preview_voice" payload={{ voiceId: "any" }} label="Get voices" disabled={disabled} />
    </div>
  );
  const known = voices.some((v) => v.id === chosen), sample = samples[chosen];
  return (
    <div className="grid gap-5 sm:grid-cols-[minmax(14rem,22rem)_1fr] sm:items-end">
      <div>
        <label htmlFor="voice" className="mb-1.5 block font-semibold">Voice</label>
        <select id="voice" className="field" value={known ? chosen : ""} disabled={pending} aria-describedby="voice-status" onChange={(e) => {
          const next = e.target.value; setChosen(next);
          start(async () => { const r = await saveVoice(projectId, next); setError(r.ok ? null : r.error); if (r.ok) router.refresh(); else setChosen(voiceId); });
        }}>
          {!known && <option value="" disabled>{chosen ? "Saved voice isn't available" : "Choose a voice"}</option>}
          {voices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </div>
      {known && (sample ? <div><p className="mb-1.5 text-sm text-muted">Sample</p><audio key={sample} controls preload="none" src={`/api/artifacts/${sample}`} className="h-10 w-full max-w-sm" /></div>
        : <StartJobButton key={chosen} projectId={projectId} kind="preview_voice" payload={{ voiceId: chosen }} label="Hear a sample" variant="secondary" disabled={disabled} />)}
      <p id="voice-status" role="status" className={`text-sm sm:col-span-2 ${error ? "text-bad" : "text-muted"}`}>{error ?? (pending ? "Saving…" : "Changing the voice means generating every scene again.")}</p>
    </div>
  );
}

/** Starts every scene that needs a voice. Each is separate work, so one failure doesn't stop the others. */
export function GenerateAll({ projectId, versionId, voiceId, sceneKeys }: { projectId: string; versionId: string; voiceId: string; sceneKeys: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button disabled={pending} onClick={() => start(async () => {
        setError(null);
        for (const sceneKey of sceneKeys) {
          const r = await startJob({ projectId, kind: "synthesize_voice", idempotencyKey: crypto.randomUUID(), payload: { voiceId }, storyboardVersionId: versionId, sceneKey });
          if (!r.ok) { setError(r.error); break; }
        }
        router.refresh();
      })}>{pending ? "Starting…" : `Generate narration for ${sceneKeys.length} ${sceneKeys.length === 1 ? "scene" : "scenes"}`}</Button>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
    </div>
  );
}
