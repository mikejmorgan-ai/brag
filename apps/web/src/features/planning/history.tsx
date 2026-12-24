import Link from "next/link";
import { buttonClass, Notice, StaleBadge } from "@/components/ui";
import type { OutlineVersion, VersionMeta } from "./data";
import { clock, sceneSeconds, totalSeconds } from "./outline";
import { RestoreButton } from "./restore-button";

const when = (iso: string) => `${new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
export function History({ projectId, versions, viewing }: { projectId: string; versions: VersionMeta[]; viewing?: string }) {
  const newest = versions[0]?.id, base = `/projects/${projectId}/storyboard`;
  return (
    <section className="mt-12" aria-labelledby="history"><h2 id="history" className="text-xl font-semibold">Version history</h2>
      <p className="mt-1 text-muted">Saved versions never change.{versions.length === 50 && " Showing the newest 50."}</p>
      <ol className="panel mt-4 divide-y divide-line">{versions.map((v) => {
        const current = v.id === (viewing ?? newest);
        return <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
          <span className="font-semibold">Version {v.version}</span><span className="text-muted">{v.origin === "ai" ? "Drafted by AI" : "Saved by hand"}, <time dateTime={v.createdAt}>{when(v.createdAt)}</time></span>
          {v.status === "approved" ? <span className="text-ok">Approved</span> : v.approvedAt && <span className="text-muted">Was approved</span>}
          <span className="ml-auto">{current ? <span className="text-muted">Showing now</span> : <Link className="inline-flex min-h-8 items-center text-[#9dbbff] underline underline-offset-4 hover:text-white" href={v.id === newest ? base : `${base}?version=${v.id}`} aria-label={`View version ${v.version}`}>View</Link>}</span></li>;
      })}</ol></section>
  );
}

export function OldVersion({ projectId, version: v, latest }: { projectId: string; version: OutlineVersion; latest: VersionMeta }) {
  return (
    <section aria-labelledby="old">
      <Notice tone="info" title={`You're looking at version ${v.version}`}><p>Version {latest.version} is the newest. Restoring saves this one again as version {latest.version + 1}.</p>
        <div className="mt-4 flex flex-wrap items-start gap-2"><RestoreButton projectId={projectId} parentId={latest.id} board={v.board} version={v.version} /><Link href={`/projects/${projectId}/storyboard`} className={buttonClass("secondary")}>Back to version {latest.version}</Link></div></Notice>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-3"><h2 id="old" className="text-xl font-semibold">{v.board.title}</h2><p className="flex items-center gap-3"><StaleBadge>Older version</StaleBadge><span className="timecode text-muted">{clock(totalSeconds(v.board.scenes))}</span></p></div>
      <ol className="mt-5 space-y-4">{v.board.scenes.map((s, i) => <li key={s.sceneKey} className="panel p-5">
        <div className="flex items-baseline justify-between gap-3"><h3 className="font-semibold">{i + 1}. {s.title}</h3><span className="timecode text-muted">{clock(sceneSeconds(s.narration))}</span></div>
        <p className="mt-1 text-muted">{s.goal}</p>
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          <div><p className="text-sm font-medium text-muted">Steps, from <span className="break-all">{s.start.url}</span></p><ol className="mt-1 list-decimal space-y-1 pl-5">{s.steps.map((x, j) => <li key={j} className="break-words">{x}</li>)}</ol></div>
          <div><p className="text-sm font-medium text-muted">Narration</p><p className="mt-1 whitespace-pre-wrap break-words">{s.narration || "None"}</p>{s.onScreenText.length > 0 && <p className="mt-3 text-sm text-muted">On screen: {s.onScreenText.join(", ")}</p>}</div>
        </div></li>)}</ol>
    </section>
  );
}
