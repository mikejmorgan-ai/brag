import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { loadProduction } from "@/features/production/data";
import { ReviewView, SampleState } from "@/features/production/review-view";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Review & Export" };
export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ video?: string | string[] }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId), { video } = await searchParams;
  return <><PageHeader title="Review & Export">Make your video, watch it, then download it or submit it for funding review.</PageHeader>
    {ctx.mode === "sample" ? <SampleState title="No video in the sample workspace" /> : <ReviewView project={project} p={await loadProduction(ctx, project)} email={ctx.email} chosen={typeof video === "string" ? video : null} />}</>;
}
