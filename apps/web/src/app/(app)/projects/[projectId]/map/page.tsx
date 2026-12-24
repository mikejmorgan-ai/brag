import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { loadMap, isReady } from "@/features/planning/data";
import { MapContent } from "@/features/planning/map-view";
import { getProject, getWorkers } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Application Map" };
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId);
  const header = <PageHeader title="Application Map">What Brag can see on your app's public pages. Everything here is optional.</PageHeader>;
  if (ctx.mode === "sample") return <>{header}<EmptyState title="Nothing to show in the sample workspace">Brag hasn't looked at this made-up app. With a database and worker connected, its real pages and pictures appear here.</EmptyState></>;
  const [view, workers] = await Promise.all([loadMap(ctx, project.id), getWorkers(ctx)]);
  return <>{header}<MapContent project={project} view={view} online={isReady(workers, "explore")} /></>;
}
