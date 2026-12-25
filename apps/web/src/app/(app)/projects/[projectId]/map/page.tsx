import type { Metadata } from "next";
import { AutoAdvance } from "@/components/auto-advance";
import { PageHeader } from "@/components/ui";
import { AssessmentView } from "@/features/planning/assessment";
import { loadMap } from "@/features/planning/data";
import { ReadinessCheck } from "@/features/planning/readiness-panel";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Application Map" };
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId);
  const data = await loadMap(ctx, project.id);
  return <><AutoAdvance key={project.id} done={!!data.result} to={`/projects/${project.id}/storyboard`} /><PageHeader title="Application Map">{project.name}</PageHeader>{ctx.mode !== "sample" && project.brief.applicationUrl && <div className="mb-8"><ReadinessCheck ctx={ctx} projectId={project.id} address={project.brief.applicationUrl} /></div>}<AssessmentView projectId={project.id} address={project.brief.applicationUrl} data={data} sample={ctx.mode === "sample"} /></>;
}
