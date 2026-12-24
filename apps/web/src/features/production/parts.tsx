import { BLOCKED_REASONS, type BlockedCode } from "@brag/contracts";
import { JobPanel } from "@/components/job-panel";
import { Notice, TextLink } from "@/components/ui";
import type { JobRow } from "./data";

export const isActive = (j: JobRow | undefined) => j?.status === "queued" || j?.status === "running";
/** The shared panel shows the general reason. This adds what the worker actually found, such as the scene and the seconds. */
export function JobState({ job, title, workerOnline }: { job: JobRow; title: string; workerOnline: boolean }) {
  const detail = job.status === "blocked" && job.message && job.message !== BLOCKED_REASONS[job.blockedCode as BlockedCode] ? job.message : null;
  return <><JobPanel key={job.id} jobId={job.id} title={title} workerOnline={workerOnline} />{detail && <p className="mt-2 text-warn">{detail}</p>}</>;
}
export function ApprovalNotice({ projectId, what }: { projectId: string; what: string }) {
  return <div className="mb-8"><Notice tone="info" title="Your latest script isn't approved yet"><p>{what} <TextLink href={`/projects/${projectId}/storyboard`}>Review and approve it</TextLink></p></Notice></div>;
}
