import { JobPanel } from "@/components/job-panel";
import { Notice, TextLink } from "@/components/ui";
import type { JobRow } from "./data";

export const isActive = (j: JobRow | undefined) => j?.status === "queued" || j?.status === "running";
export function JobState({ job, title, workerOnline }: { job: JobRow; title: string; workerOnline: boolean }) {
  return <JobPanel key={job.id} jobId={job.id} title={title} workerOnline={workerOnline} active={isActive(job)} />;
}
export function ApprovalNotice({ projectId, what }: { projectId: string; what: string }) {
  return <div className="mb-8"><Notice tone="info" title="Your latest script isn't approved yet"><p>{what} <TextLink href={`/projects/${projectId}/storyboard`}>Review and approve it</TextLink></p></Notice></div>;
}
