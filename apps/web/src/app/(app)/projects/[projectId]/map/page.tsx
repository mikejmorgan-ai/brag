import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { AssessmentView } from "@/features/planning/assessment";
import { loadMap } from "@/features/planning/data";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Application Map" };
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId);
  return <><PageHeader title="Application Map">{project.name}</PageHeader><AssessmentView projectId={project.id} address={project.brief.applicationUrl} data={await loadMap(ctx, project.id)} sample={ctx.mode === "sample"} /></>;
}
