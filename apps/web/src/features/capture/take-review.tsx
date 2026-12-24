"use client";
import { useEffect, useRef, useState } from "react";
import { startJob } from "@/app/actions";
import { Button, Notice } from "@/components/ui";
import { prepareUpload } from "./actions";
import type { Recorder, Take } from "./recorder";
import { deleteTake, saveTake } from "./takes";
import { ResumableUpload } from "./upload";

const mb = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
const ENDED: Partial<Record<Take["endedBy"], string>> = {
  sharing: "Sharing stopped, so the recording ended there. Check that it shows the whole scene.",
  limit: "The recording reached the 3-minute limit and stopped. Check that it shows the whole scene.",
  saved: "This take was saved in this browser. Check that it shows the whole scene.",
};
type Step = { name: "review" } | { name: "sending"; sent: number } | { name: "failed"; message: string };

export function TakeReview({ take, recorder, projectId, versionId, sceneKey, onSent, onAgain }: {
  take: Take; recorder: Recorder; projectId: string; versionId: string; sceneKey: string; onSent: (jobId: string) => void; onAgain: () => void;
}) {
  const [step, setStep] = useState<Step>({ name: "review" });
  const [unplayable, setUnplayable] = useState(false);
  // Kept between tries, so "Try again" continues the same upload instead of starting or recording over.
  const progress = useRef<{ upload: ResumableUpload; path: string; done: boolean } | null>(null);
  const key = useRef<string | null>(null);
  const canceled = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { video.current?.focus(); }, []);
  useEffect(() => () => { if (progress.current && !progress.current.done) progress.current.upload.cancel(); }, []);
  const sending = step.name === "sending";
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);

  const send = async () => {
    canceled.current = false;
    setStep({ name: "sending", sent: 0 });
    try {
      if (!progress.current) {
        const ticket = await prepareUpload({ projectId, type: take.type });
        if (canceled.current) return;
        if (!ticket.ok) return setStep({ name: "failed", message: ticket.error });
        progress.current = { path: ticket.data.path, done: false, upload: new ResumableUpload({ baseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!, apiKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
          token: ticket.data.token, path: ticket.data.path, file: take.blob, contentType: take.type === "mov" ? "video/quicktime" : `video/${take.type}` }) };
      }
      const p = progress.current;
      if (!p.done) { await p.upload.run((sent) => setStep({ name: "sending", sent })); p.done = true; }
      key.current ??= crypto.randomUUID();
      const job = await startJob({ projectId, kind: "process_recording", payload: { uploadPath: p.path }, storyboardVersionId: versionId, sceneKey, idempotencyKey: key.current });
      if (!job.ok) return setStep({ name: "failed", message: job.error });
      if (take.info) await saveTake({ ...take.info, jobId: job.data.jobId });
      onSent(job.data.jobId);
    } catch (e) {
      if (canceled.current) return;
      // An upload link lasts two hours. After a refusal, ask for a new one next time.
      if (e instanceof Error && "status" in e && Number(e.status) >= 400) progress.current = null;
      setStep({ name: "failed", message: e instanceof Error && e.name === "UploadError" ? e.message : "The upload didn't finish. Check your connection." });
    }
  };
  const cancel = () => { canceled.current = true; progress.current?.upload.cancel(); progress.current = null; setStep({ name: "review" }); };

  return (
    <div>
      <h3 className="text-lg font-semibold">Watch it back</h3>
      <p className="mt-1 text-muted">{ENDED[take.endedBy] ?? "Is the whole scene there, with nothing private on screen? It's still only on this computer."}</p>
      <video ref={video} src={take.url} controls playsInline tabIndex={0} aria-label="Your recording" className="mt-4 aspect-video w-full rounded-xl border border-line bg-black"
        onError={() => setUnplayable(true)}
        // Browser recordings don't store their length. Jumping to the end once makes the player work it out.
        onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.duration === Infinity) { v.ontimeupdate = () => { v.ontimeupdate = null; v.currentTime = 0; }; v.currentTime = 1e7; } }} />
      {unplayable && <div className="mt-4"><Notice tone="error" title="This browser can't play that file">You can still send it, and Brag will check it. If that fails, use an MP4 or WebM file.</Notice></div>}
      {step.name === "failed" && <div className="mt-4"><Notice tone="error" title="Your recording wasn't sent">{step.message} The recording is still on this computer.</Notice></div>}
      {sending ? (
        <div className="mt-5">
          <label htmlFor="upload" className="block font-medium">{step.sent >= take.blob.size ? "Sent. Starting the check…" : `Uploading ${mb(step.sent)} of ${mb(take.blob.size)}`}</label>
          <progress id="upload" value={step.sent} max={take.blob.size} className="mt-2 h-2 w-full accent-accent" />
          <Button variant="secondary" className="mt-3" onClick={cancel}>Cancel upload</Button>
        </div>
      ) : (
        <div className="mt-5 flex flex-wrap gap-3">
          <Button onClick={() => void send()}>{step.name === "failed" ? "Try again" : "Use this take"}</Button>
          <Button variant="secondary" onClick={() => { if (take.info) void deleteTake(take.info.id); recorder.reset(); onAgain(); }}>{take.endedBy === "file" ? "Choose something else" : "Record again"}</Button>
        </div>
      )}
    </div>
  );
}
